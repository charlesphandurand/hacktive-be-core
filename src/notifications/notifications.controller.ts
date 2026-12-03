import { Request, Response } from 'express';
import { sendPaginated, sendSuccess } from '../../lib/response';
import {
  AdminSendNotificationDTO,
  ListNotificationsQueryDTO,
  NotificationCategory,
  RegisterDeviceTokenDTO,
  UpdatePreferencesDTO,
} from './notifications.model';
import { notificationsService, NotificationsService } from './notifications.service';

export class NotificationsController {
  constructor(private readonly service: NotificationsService = notificationsService) {}

  // =========================================================================
  // Customer Endpoints
  // =========================================================================

  listCustomerNotifications = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ListNotificationsQueryDTO;
    const result = await this.service.listNotifications({ userId: req.auth!.sub }, query);
    sendPaginated(res, 200, 'Notifications retrieved', result.data, result.meta);
  };

  getCustomerNotificationById = async (req: Request, res: Response): Promise<void> => {
    const notificationId = Number(req.params.notificationId);
    const data = await this.service.getNotificationById(
      { userId: req.auth!.sub },
      notificationId
    );
    sendSuccess(res, 200, 'Notification retrieved', data);
  };

  markCustomerNotificationRead = async (req: Request, res: Response): Promise<void> => {
    const notificationId = Number(req.params.notificationId);
    const data = await this.service.markAsRead({ userId: req.auth!.sub }, notificationId);
    sendSuccess(res, 200, 'Notification marked as read', data);
  };

  markAllCustomerNotificationsRead = async (req: Request, res: Response): Promise<void> => {
    const category = (req.body as { category?: NotificationCategory } | undefined)?.category;
    const data = await this.service.markAllAsRead({ userId: req.auth!.sub }, category);
    sendSuccess(res, 200, 'All matching notifications marked as read', data);
  };

  getPreferences = async (req: Request, res: Response): Promise<void> => {
    const data = await this.service.getPreferences(req.auth!.sub);
    sendSuccess(res, 200, 'Notification preferences retrieved', data);
  };

  updatePreferences = async (req: Request, res: Response): Promise<void> => {
    const data = await this.service.updatePreferences(
      req.auth!.sub,
      req.body as UpdatePreferencesDTO
    );
    sendSuccess(res, 200, 'Notification preferences updated', data);
  };

  getUpcomingPreview = async (req: Request, res: Response): Promise<void> => {
    const data = await this.service.getUpcomingPreview(req.auth!.sub);
    sendSuccess(res, 200, 'Upcoming notification preview retrieved', data);
  };

  registerDeviceToken = async (req: Request, res: Response): Promise<void> => {
    const data = await this.service.registerDeviceToken(
      req.auth!.sub,
      req.body as RegisterDeviceTokenDTO
    );
    sendSuccess(res, 200, 'Device push token registered', data);
  };

  listDeviceTokens = async (req: Request, res: Response): Promise<void> => {
    const data = await this.service.listDeviceTokens(req.auth!.sub);
    sendSuccess(res, 200, 'Device push tokens retrieved', data);
  };

  deactivateDeviceToken = async (req: Request, res: Response): Promise<void> => {
    const deviceTokenId = Number(req.params.deviceTokenId);
    const data = await this.service.deactivateDeviceToken(req.auth!.sub, deviceTokenId);
    sendSuccess(res, 200, 'Device push token deactivated', data);
  };

  // =========================================================================
  // Admin Endpoints
  // =========================================================================

  listAdminNotifications = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ListNotificationsQueryDTO;
    const result = await this.service.listNotifications({ adminId: req.auth!.sub }, query);
    sendPaginated(res, 200, 'Notifications retrieved', result.data, result.meta);
  };

  getAdminNotificationById = async (req: Request, res: Response): Promise<void> => {
    const notificationId = Number(req.params.notificationId);
    const data = await this.service.getNotificationById(
      { adminId: req.auth!.sub },
      notificationId
    );
    sendSuccess(res, 200, 'Notification retrieved', data);
  };

  markAdminNotificationRead = async (req: Request, res: Response): Promise<void> => {
    const notificationId = Number(req.params.notificationId);
    const data = await this.service.markAsRead({ adminId: req.auth!.sub }, notificationId);
    sendSuccess(res, 200, 'Notification marked as read', data);
  };

  markAllAdminNotificationsRead = async (req: Request, res: Response): Promise<void> => {
    const category = (req.body as { category?: NotificationCategory } | undefined)?.category;
    const data = await this.service.markAllAsRead({ adminId: req.auth!.sub }, category);
    sendSuccess(res, 200, 'All matching notifications marked as read', data);
  };

  adminSendNotification = async (req: Request, res: Response): Promise<void> => {
    const data = await this.service.adminSendNotification(
      req.body as AdminSendNotificationDTO
    );
    sendSuccess(res, 201, 'Notification dispatched', data);
  };
}
