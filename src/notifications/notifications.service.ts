import { AppDataSource } from '../../db/data-source';
import { directApiClient } from '../../lib/direct-api-client';
import { BadRequestError, NotFoundError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { Decimal, Money } from '../../lib/money';
import { ExpoPushMessage, sendExpoPushMessages } from '../../lib/push-notifier';
import { AccountEntity } from '../accounts/accounts.model';
import { AdminUserEntity, UserEntity } from '../auth/auth.model';
import { BillerEntity } from '../billers/billers.model';
import { SubscriptionMandateEntity } from '../subscriptions/subscriptions.model';
import {
  AdminSendNotificationDTO,
  AdminSendResultDTO,
  BuildReminderInput,
  ListNotificationsQueryDTO,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationDTO,
  NotificationEntity,
  NotificationInboxResult,
  NotificationPreferenceDTO,
  NotificationPreferenceEntity,
  ReadAllResultDTO,
  RegisterDeviceTokenDTO,
  SendNotificationInput,
  UpcomingPreviewDTO,
  UpcomingPreviewItemDTO,
  UpdatePreferencesDTO,
  UserDeviceTokenDTO,
  UserDeviceTokenEntity,
} from './notifications.model';

type NotificationOwner = { userId: number } | { adminId: number };

function parseMetadataSafely(raw: string | null): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    logger.warn('Corrupt notification METADATA_JSON encountered; returning null');
    return null;
  }
}

function mapCategoryToAndroidChannelId(category: NotificationCategory): string {
  switch (category) {
    case 'SUBSCRIPTION':
      return 'subsync-alerts';
    case 'TRANSACTION':
      return 'subsync-transactions';
    default:
      return 'default';
  }
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNotificationDTO(entity: NotificationEntity): NotificationDTO {
  return {
    notificationId: entity.notificationId,
    userId: entity.userId ?? null,
    adminId: entity.adminId ?? null,
    category: entity.category,
    eventType: entity.eventType,
    title: entity.title,
    body: entity.body,
    referenceType: entity.referenceType ?? null,
    referenceId: entity.referenceId ?? null,
    metadata: parseMetadataSafely(entity.metadataJson ?? null),
    channel: entity.channel,
    deliveryStatus: entity.deliveryStatus,
    isRead: entity.isRead,
    readAt: entity.readAt ? toIsoString(entity.readAt) : null,
    createdAt: toIsoString(entity.createdAt),
  };
}

function toPreferenceDTO(entity: NotificationPreferenceEntity): NotificationPreferenceDTO {
  return {
    prefId: entity.prefId,
    userId: entity.userId,
    daysBefore: entity.daysBefore,
    isEnabled: entity.isEnabled,
    alertOnPriceHike: entity.alertOnPriceHike,
    updatedAt: toIsoString(entity.updatedAt),
  };
}

function toDeviceTokenDTO(entity: UserDeviceTokenEntity): UserDeviceTokenDTO {
  return {
    deviceTokenId: entity.deviceTokenId,
    userId: entity.userId,
    deviceId: entity.deviceId,
    expoPushToken: entity.expoPushToken,
    platform: entity.platform,
    deviceName: entity.deviceName ?? null,
    isActive: entity.isActive,
    lastUsedAt: entity.lastUsedAt ? toIsoString(entity.lastUsedAt) : null,
  };
}

/**
 * Core service powering multi-domain customer & admin notification inboxes,
 * Expo Push (Android FCM / iOS APNs) device token registry & delivery,
 * and subscription reminder preferences + price hike anomaly detection.
 */
export class NotificationsService {
  /** Evaluates whether currentAmount strictly exceeds +20% above previousAmount using decimal.js. */
  evaluatePriceHike(
    previousAmount: Decimal,
    currentAmount: Decimal
  ): { isPriceHike: boolean; increasePercent: string; thresholdAmount: string } {
    if (Money.lte(previousAmount, 0)) {
      return {
        isPriceHike: false,
        increasePercent: '0.00',
        thresholdAmount: '0.00',
      };
    }

    // Compare against unrounded +20% threshold so 33333.33 -> 40000.00 (> 39999.996) flags properly.
    const thresholdDec = Money.mul(previousAmount, '1.20');
    const isPriceHike = Money.gt(currentAmount, thresholdDec);
    const increasePercent = Money.toFixed2(Money.percentIncrease(previousAmount, currentAmount));

    return {
      isPriceHike,
      increasePercent,
      thresholdAmount: Money.toFixed2(thresholdDec),
    };
  }

  /** Builds a deduplicated subscription reminder payload, or null when Silent Auto-Debit is active. */
  buildReminderPayload(input: BuildReminderInput): SendNotificationInput | null {
    if (!input.isEnabled) {
      return null;
    }

    const previousDec = Money.from(input.previousAmount);
    const upcomingDec = Money.from(input.upcomingAmount);
    const feeDec = Money.from(input.bniFee);
    const totalDec = Money.add(upcomingDec, feeDec);
    const balanceDec = Money.from(input.accountBalance);

    const hikeEval = this.evaluatePriceHike(previousDec, upcomingDec);
    const priceHikeDetected = input.alertOnPriceHike && hikeEval.isPriceHike;
    const balanceSufficient = Money.gte(balanceDec, totalDec);
    const name = input.billerDisplayName;
    const when = input.daysBefore === 1 ? 'besok' : `${input.daysBefore} hari lagi`;

    return {
      userId: input.userId,
      category: 'SUBSCRIPTION',
      eventType: priceHikeDetected ? 'PRICE_HIKE_ALERT' : 'MANDATE_REMINDER',
      title: priceHikeDetected ? `Tarif ${name} naik` : `Pengingat debet: ${name}`,
      body: priceHikeDetected
        ? 'Tagihan bulan ini lebih tinggi dari biasanya. Cek rinciannya sebelum didebet.'
        : `Autodebet ${name} dijalankan ${when}. Pastikan saldo cukup, ya.`,
      referenceType: 'MANDATE',
      referenceId: String(input.mandateId),
      channel: 'BOTH',
      dedupKey: `reminder:m${input.mandateId}:${input.businessDateWib}`,
      metadata: {
        flags: {
          priceHikeDetected,
          balanceSufficient,
        },
        estimatedAmount: Money.toFixed2(upcomingDec),
        bniFee: Money.toFixed2(feeDec),
        totalEstimated: Money.toFixed2(totalDec),
        daysBefore: input.daysBefore,
        actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
        billerName: name,
        dueDate: input.dueDate,
      },
    };
  }

  /**
   * Persists a notification (with Exclusive Arc validation and optional dedupKey idempotency)
   * and dispatches Expo Push messages to active customer devices when applicable.
   */
  async send(
    input: SendNotificationInput
  ): Promise<{ notification: NotificationDTO; deduplicated: boolean }> {
    const hasUser = input.userId !== null && input.userId !== undefined;
    const hasAdmin = input.adminId !== null && input.adminId !== undefined;
    if (hasUser === hasAdmin) {
      throw new BadRequestError(
        'VALIDATION_ERROR',
        'Exactly one of userId or adminId must be provided'
      );
    }

    const notifRepo = AppDataSource.getRepository(NotificationEntity);
    if (input.dedupKey) {
      const existing = await notifRepo.findOne({ where: { dedupKey: input.dedupKey } });
      if (existing) {
        return {
          notification: toNotificationDTO(existing),
          deduplicated: true,
        };
      }
    }

    const effectiveChannel: NotificationChannel = hasAdmin
      ? 'IN_APP'
      : (input.channel ?? 'BOTH');
    const shouldPush = hasUser && (effectiveChannel === 'PUSH' || effectiveChannel === 'BOTH');
    const initialStatus: NotificationDeliveryStatus = shouldPush ? 'PENDING' : 'SENT';

    const saved = await notifRepo.save(
      notifRepo.create({
        userId: hasUser ? input.userId! : null,
        adminId: hasAdmin ? input.adminId! : null,
        category: input.category,
        eventType: input.eventType,
        title: input.title,
        body: input.body,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        metadataJson: input.metadata ? JSON.stringify(input.metadata) : null,
        channel: effectiveChannel,
        deliveryStatus: initialStatus,
        isRead: false,
        readAt: null,
        dedupKey: input.dedupKey ?? null,
        createdAt: new Date(),
      })
    );

    if (!shouldPush) {
      return {
        notification: toNotificationDTO(saved),
        deduplicated: false,
      };
    }

    const tokenRepo = AppDataSource.getRepository(UserDeviceTokenEntity);
    const activeTokens = await tokenRepo.find({
      where: { userId: input.userId!, isActive: true },
    });

    if (activeTokens.length === 0) {
      saved.deliveryStatus = 'SKIPPED';
      const skippedRow = await notifRepo.save(saved);
      return {
        notification: toNotificationDTO(skippedRow),
        deduplicated: false,
      };
    }

    const unreadCount = await notifRepo.count({
      where: { userId: input.userId!, isRead: false },
    });

    const channelId = mapCategoryToAndroidChannelId(saved.category);
    const parsedMetadata = input.metadata ?? null;
    const messages: ExpoPushMessage[] = activeTokens.map((token) => ({
      to: token.expoPushToken,
      title: saved.title,
      body: saved.body,
      sound: 'default',
      priority: 'high',
      channelId,
      badge: unreadCount,
      ...(saved.eventType === 'MANDATE_REMINDER' ? { ttl: 86400 } : {}),
      data: {
        notificationId: saved.notificationId,
        category: saved.category,
        eventType: saved.eventType,
        referenceType: saved.referenceType,
        referenceId: saved.referenceId,
        metadata: parsedMetadata,
      },
    }));

    try {
      const tickets = await sendExpoPushMessages(messages);
      const now = new Date();
      let succeededCount = 0;

      for (let i = 0; i < activeTokens.length; i += 1) {
        const token = activeTokens[i];
        const ticket = tickets[i];

        if (ticket?.status === 'ok') {
          succeededCount += 1;
          token.lastUsedAt = now;
          token.updatedAt = now;
          await tokenRepo.save(token);
        } else if (
          ticket?.status === 'error' &&
          ticket.details?.error === 'DeviceNotRegistered'
        ) {
          token.isActive = false;
          token.updatedAt = now;
          await tokenRepo.save(token);
        }
      }

      saved.deliveryStatus = succeededCount > 0 ? 'SENT' : 'FAILED';
    } catch (err) {
      logger.error('Expo Push dispatch failed; preserving notification as FAILED', {
        notificationId: saved.notificationId,
        userId: saved.userId,
        error: err instanceof Error ? err.message : String(err),
      });
      saved.deliveryStatus = 'FAILED';
    }

    const finalRow = await notifRepo.save(saved);
    return {
      notification: toNotificationDTO(finalRow),
      deduplicated: false,
    };
  }

  /** Dispatches multiple notifications sequentially, preserving individual deduplication results. */
  async sendBulk(
    inputs: SendNotificationInput[]
  ): Promise<Array<{ notification: NotificationDTO; deduplicated: boolean }>> {
    const results: Array<{ notification: NotificationDTO; deduplicated: boolean }> = [];
    for (const item of inputs) {
      results.push(await this.send(item));
    }
    return results;
  }

  /** Lists paginated inbox items and unread count strictly scoped to a customer or admin owner. */
  async listNotifications(
    owner: NotificationOwner,
    query: ListNotificationsQueryDTO
  ): Promise<NotificationInboxResult> {
    const notifRepo = AppDataSource.getRepository(NotificationEntity);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const where: Record<string, unknown> = { ...owner };
    if (query.category) {
      where.category = query.category;
    }
    if (query.isRead !== undefined) {
      where.isRead = query.isRead;
    }

    const [rows, total] = await notifRepo.findAndCount({
      where,
      order: { createdAt: 'DESC', notificationId: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    const unreadCount = await notifRepo.count({
      where: { ...owner, isRead: false },
    });

    return {
      data: {
        unreadCount,
        items: rows.map(toNotificationDTO),
      },
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  /** Retrieves a single notification verifying strict owner isolation. */
  async getNotificationById(
    owner: NotificationOwner,
    notificationId: number
  ): Promise<NotificationDTO> {
    const row = await AppDataSource.getRepository(NotificationEntity).findOne({
      where: { notificationId, ...owner },
    });
    if (!row) {
      throw new NotFoundError('NOT_FOUND', 'Notification not found');
    }
    return toNotificationDTO(row);
  }

  /** Marks an owned notification read idempotently while preserving an existing readAt timestamp. */
  async markAsRead(owner: NotificationOwner, notificationId: number): Promise<NotificationDTO> {
    const notifRepo = AppDataSource.getRepository(NotificationEntity);
    const row = await notifRepo.findOne({
      where: { notificationId, ...owner },
    });
    if (!row) {
      throw new NotFoundError('NOT_FOUND', 'Notification not found');
    }

    if (!row.isRead) {
      row.isRead = true;
      row.readAt = new Date();
      const updated = await notifRepo.save(row);
      return toNotificationDTO(updated);
    }

    return toNotificationDTO(row);
  }

  /** Marks all unread notifications (optionally filtered by category) for an owner as read. */
  async markAllAsRead(
    owner: NotificationOwner,
    category?: NotificationCategory
  ): Promise<ReadAllResultDTO> {
    const notifRepo = AppDataSource.getRepository(NotificationEntity);
    const criteria: Record<string, unknown> = { ...owner, isRead: false };
    if (category) {
      criteria.category = category;
    }

    const res = await notifRepo.update(criteria, {
      isRead: true,
      readAt: new Date(),
    });
    const unreadCount = await notifRepo.count({
      where: { ...owner, isRead: false },
    });

    return {
      updatedCount: res.affected ?? 0,
      unreadCount,
    };
  }

  /** Fetches the customer's reminder preference, auto-provisioning default H-3 settings if absent. */
  async getPreferences(userId: number): Promise<NotificationPreferenceDTO> {
    const prefRepo = AppDataSource.getRepository(NotificationPreferenceEntity);
    let pref = await prefRepo.findOne({ where: { userId } });

    if (!pref) {
      pref = await prefRepo.save(
        prefRepo.create({
          userId,
          daysBefore: 3,
          isEnabled: true,
          alertOnPriceHike: true,
          updatedAt: new Date(),
        })
      );
    }

    return toPreferenceDTO(pref);
  }

  /** Creates or updates the customer's subscription reminder preferences. */
  async updatePreferences(
    userId: number,
    dto: UpdatePreferencesDTO
  ): Promise<NotificationPreferenceDTO> {
    const prefRepo = AppDataSource.getRepository(NotificationPreferenceEntity);
    const existing = await prefRepo.findOne({ where: { userId } });

    const saved = existing
      ? await prefRepo.save(
          Object.assign(existing, {
            daysBefore: dto.daysBefore,
            isEnabled: dto.isEnabled,
            alertOnPriceHike: dto.alertOnPriceHike,
            updatedAt: new Date(),
          })
        )
      : await prefRepo.save(
          prefRepo.create({
            userId,
            daysBefore: dto.daysBefore,
            isEnabled: dto.isEnabled,
            alertOnPriceHike: dto.alertOnPriceHike,
            updatedAt: new Date(),
          })
        );

    return toPreferenceDTO(saved);
  }

  /** Computes live upcoming reminder previews, price hike flags, and balance sufficiency for ACTIVE mandates. */
  async getUpcomingPreview(userId: number): Promise<UpcomingPreviewDTO> {
    const preferences = await this.getPreferences(userId);
    const mandates = await AppDataSource.getRepository(SubscriptionMandateEntity).find({
      where: { userId, status: 'ACTIVE' },
      relations: ['biller', 'account'],
      order: { mandateId: 'ASC' },
    });

    const billerRepo = AppDataSource.getRepository(BillerEntity);
    const accountRepo = AppDataSource.getRepository(AccountEntity);
    const items: UpcomingPreviewItemDTO[] = [];

    for (const mandate of mandates) {
      const biller =
        mandate.biller ??
        (await billerRepo.findOne({ where: { billerId: mandate.billerId } }));
      const account =
        mandate.account ??
        (await accountRepo.findOne({ where: { accountId: mandate.accountId } }));

      if (!biller || !account) {
        continue;
      }

      let upcomingAmount = Money.from(mandate.lastDetectedAmount);
      if (mandate.priceHikeAmount !== null && mandate.priceHikeAmount !== undefined) {
        upcomingAmount = Money.from(mandate.priceHikeAmount);
      } else if (biller.billingNature === 'FIXED') {
        upcomingAmount = Money.from(biller.fixedAmount);
      } else {
        try {
          const inquiry = await directApiClient.inquiryBill(biller.endpointUrl, {
            billerCode: biller.billerCode,
            customerRefNumber: mandate.customerRefNumber,
          });
          upcomingAmount = Money.from(inquiry.amount);
        } catch (err) {
          logger.warn('Direct API inquiry fallback to lastDetectedAmount in upcoming preview', {
            mandateId: mandate.mandateId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const bniFee = Money.from(biller.bniFee);
      const totalEstimated = Money.add(upcomingAmount, bniFee);
      const hike = this.evaluatePriceHike(Money.from(mandate.lastDetectedAmount), upcomingAmount);
      const priceHikeDetected = preferences.alertOnPriceHike && hike.isPriceHike;
      const balanceSufficient = Money.gte(account.balance, totalEstimated);

      items.push({
        mandateId: mandate.mandateId,
        billerId: biller.billerId,
        billerCode: biller.billerCode,
        billerName: biller.displayName,
        billingCycleDay: mandate.billingCycleDay,
        estimatedAmount: Money.toFixed2(upcomingAmount),
        bniFee: Money.toFixed2(bniFee),
        totalEstimated: Money.toFixed2(totalEstimated),
        priceHikeDetected,
        increasePercent: hike.increasePercent,
        balanceSufficient,
      });
    }

    return { preferences, items };
  }

  /** Registers or refreshes an Expo Push Token, cleanly re-binding tokens on shared physical devices. */
  async registerDeviceToken(
    userId: number,
    dto: RegisterDeviceTokenDTO
  ): Promise<UserDeviceTokenDTO> {
    const tokenRepo = AppDataSource.getRepository(UserDeviceTokenEntity);
    const now = new Date();

    const byToken = await tokenRepo.findOne({ where: { expoPushToken: dto.expoPushToken } });
    if (byToken) {
      const updated = await tokenRepo.save(
        Object.assign(byToken, {
          userId,
          deviceId: dto.deviceId,
          platform: dto.platform,
          deviceName: dto.deviceName ?? null,
          isActive: true,
          lastUsedAt: now,
          updatedAt: now,
        })
      );
      return toDeviceTokenDTO(updated);
    }

    const byDevice = await tokenRepo.findOne({ where: { userId, deviceId: dto.deviceId } });
    if (byDevice) {
      const updated = await tokenRepo.save(
        Object.assign(byDevice, {
          expoPushToken: dto.expoPushToken,
          platform: dto.platform,
          deviceName: dto.deviceName ?? null,
          isActive: true,
          lastUsedAt: now,
          updatedAt: now,
        })
      );
      return toDeviceTokenDTO(updated);
    }

    const created = await tokenRepo.save(
      tokenRepo.create({
        userId,
        deviceId: dto.deviceId,
        expoPushToken: dto.expoPushToken,
        platform: dto.platform,
        deviceName: dto.deviceName ?? null,
        isActive: true,
        lastUsedAt: now,
        createdAt: now,
        updatedAt: now,
      })
    );
    // Explicitly ensure isActive: true on newly created row (avoids Oracle default transformer ambiguity)
    return {
      ...toDeviceTokenDTO(created),
      isActive: true,
    };
  }

  /** Lists active Expo Push device tokens for the authenticated customer. */
  async listDeviceTokens(userId: number): Promise<UserDeviceTokenDTO[]> {
    const tokens = await AppDataSource.getRepository(UserDeviceTokenEntity).find({
      where: { userId, isActive: true },
      order: { deviceTokenId: 'ASC' },
    });
    return tokens.map(toDeviceTokenDTO);
  }

  /** Soft-deactivates an owned Expo Push device token idempotently (mobile logout). */
  async deactivateDeviceToken(
    userId: number,
    deviceTokenId: number
  ): Promise<UserDeviceTokenDTO> {
    const tokenRepo = AppDataSource.getRepository(UserDeviceTokenEntity);
    const token = await tokenRepo.findOne({ where: { deviceTokenId, userId } });
    if (!token) {
      throw new NotFoundError('NOT_FOUND', 'Device token not found');
    }

    if (token.isActive) {
      token.isActive = false;
      token.updatedAt = new Date();
      const updated = await tokenRepo.save(token);
      return toDeviceTokenDTO(updated);
    }

    return toDeviceTokenDTO(token);
  }

  /** Dispatches targeted or broadcast notifications from the Admin Ops portal. */
  async adminSendNotification(dto: AdminSendNotificationDTO): Promise<AdminSendResultDTO> {
    const baseFields = {
      category: dto.category,
      eventType: dto.eventType,
      title: dto.title,
      body: dto.body,
      referenceType: dto.referenceType ?? null,
      referenceId: dto.referenceId ?? null,
      metadata: dto.metadata ?? null,
    };

    if (dto.targetType === 'CUSTOMER') {
      const user = await AppDataSource.getRepository(UserEntity).findOne({
        where: { userId: dto.userId! },
      });
      if (!user) {
        throw new NotFoundError('NOT_FOUND', 'Target customer not found');
      }

      const result = await this.send({
        userId: user.userId,
        ...baseFields,
        channel: dto.channel,
        dedupKey: dto.dedupKey ?? null,
      });

      return {
        targetType: dto.targetType,
        recipientCount: 1,
        sentCount: result.deduplicated ? 0 : 1,
        deduplicatedCount: result.deduplicated ? 1 : 0,
        notification: result.notification,
      };
    }

    if (dto.targetType === 'ADMIN') {
      const admin = await AppDataSource.getRepository(AdminUserEntity).findOne({
        where: { adminId: dto.adminId! },
      });
      if (!admin) {
        throw new NotFoundError('NOT_FOUND', 'Target admin not found');
      }

      const result = await this.send({
        adminId: admin.adminId,
        ...baseFields,
        channel: 'IN_APP',
        dedupKey: dto.dedupKey ?? null,
      });

      return {
        targetType: dto.targetType,
        recipientCount: 1,
        sentCount: result.deduplicated ? 0 : 1,
        deduplicatedCount: result.deduplicated ? 1 : 0,
        notification: result.notification,
      };
    }

    if (dto.targetType === 'ALL_CUSTOMERS') {
      const activeUsers = await AppDataSource.getRepository(UserEntity).find({
        where: { status: 'ACTIVE' },
        order: { userId: 'ASC' },
      });
      const results = await this.sendBulk(
        activeUsers.map((user) => ({
          userId: user.userId,
          ...baseFields,
          channel: dto.channel,
          dedupKey: dto.dedupKey ? `${dto.dedupKey}:u${user.userId}` : null,
        }))
      );
      const deduplicatedCount = results.filter((r) => r.deduplicated).length;

      return {
        targetType: dto.targetType,
        recipientCount: activeUsers.length,
        sentCount: results.length - deduplicatedCount,
        deduplicatedCount,
      };
    }

    const activeAdmins = await AppDataSource.getRepository(AdminUserEntity).find({
      where: { status: 'ACTIVE' },
      order: { adminId: 'ASC' },
    });
    const results = await this.sendBulk(
      activeAdmins.map((admin) => ({
        adminId: admin.adminId,
        ...baseFields,
        channel: 'IN_APP',
        dedupKey: dto.dedupKey ? `${dto.dedupKey}:a${admin.adminId}` : null,
      }))
    );
    const deduplicatedCount = results.filter((r) => r.deduplicated).length;

    return {
      targetType: dto.targetType,
      recipientCount: activeAdmins.length,
      sentCount: results.length - deduplicatedCount,
      deduplicatedCount,
    };
  }
}

export const notificationsService = new NotificationsService();
