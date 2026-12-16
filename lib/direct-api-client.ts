import axios from 'axios';
import { AppError, ServiceUnavailableError } from './errors';
import { Money } from './money';

export interface DirectInquiryRequest {
  billerCode: string;
  customerRefNumber: string;
}

export interface DirectInquiryResponse {
  amount: string;
  customerName?: string;
  responseCode: string;
  billingCycleDay?: number;
}

export interface DirectChargeRequest {
  idempotencyKey: string;
  customerRefNumber: string;
  amount: string;
}

export interface DirectChargeResponse {
  responseCode: string;
  partnerRef: string;
}

function getTimeoutMs(): number {
  return Number(process.env.DIRECT_API_TIMEOUT_MS || 5000);
}

function isMockMode(): boolean {
  return process.env.DIRECT_API_MOCK_MODE !== 'false';
}

export const directApiClient = {
  async inquiryBill(
    endpointUrl: string,
    payload: DirectInquiryRequest
  ): Promise<DirectInquiryResponse> {
    if (isMockMode()) {
      const applyQaPriceHike = (baseAmount: string): string =>
        payload.customerRefNumber.endsWith('99')
          ? Money.toFixed2(Money.mul(Money.from(baseAmount), '1.25'))
          : baseAmount;

      if (payload.billerCode === 'PLN_POST') {
        return {
          amount: applyQaPriceHike('1850000.00'),
          customerName: 'RATNA SARI',
          responseCode: '200',
          billingCycleDay: 20,
        };
      }
      if (payload.billerCode === 'TELKOM_INDI') {
        return {
          amount: applyQaPriceHike('425000.00'),
          customerName: 'DIMAS ADITYA',
          responseCode: '200',
          billingCycleDay: 15,
        };
      }
      return {
        amount: applyQaPriceHike('100000.00'),
        customerName: 'SUBSCRIBER',
        responseCode: '200',
      };
    }

    try {
      const response = await axios.post<{
        amount: string | number;
        customerName?: string;
        responseCode?: string;
        billingCycleDay?: number;
        dueDay?: number;
      }>(endpointUrl, payload, {
        timeout: getTimeoutMs(),
        headers: { 'Content-Type': 'application/json' },
      });

      const rawCycleDay = response.data.billingCycleDay ?? response.data.dueDay;
      const billingCycleDay =
        typeof rawCycleDay === 'number' &&
        Number.isInteger(rawCycleDay) &&
        rawCycleDay >= 1 &&
        rawCycleDay <= 31
          ? rawCycleDay
          : undefined;

      return {
        amount: Money.toFixed2(response.data.amount),
        customerName: response.data.customerName,
        responseCode: response.data.responseCode || String(response.status),
        ...(billingCycleDay !== undefined ? { billingCycleDay } : {}),
      };
    } catch (err) {
      if (axios.isAxiosError(err)) {
        if (err.code === 'ECONNABORTED' || err.response?.status === 504) {
          throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Partner Direct API timed out');
        }
        const status = err.response?.status ?? 503;
        if (status >= 400 && status < 500) {
          throw new AppError(400, 'PARTNER_INQUIRY_REJECTED', 'Partner rejected bill inquiry');
        }
      }
      throw new ServiceUnavailableError(
        'PARTNER_UNAVAILABLE',
        'Partner Direct API is temporarily unavailable'
      );
    }
  },

  async chargeBill(
    endpointUrl: string,
    payload: DirectChargeRequest
  ): Promise<DirectChargeResponse> {
    if (isMockMode()) {
      return {
        responseCode: '200',
        partnerRef: 'MOCK-PARTNER-REF-001',
      };
    }

    try {
      const response = await axios.post<{ responseCode?: string; partnerRef?: string }>(
        endpointUrl,
        {
          customerRefNumber: payload.customerRefNumber,
          amount: payload.amount,
        },
        {
          timeout: getTimeoutMs(),
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': payload.idempotencyKey,
          },
        }
      );

      return {
        responseCode: response.data.responseCode || String(response.status),
        partnerRef: response.data.partnerRef || 'PARTNER-REF-OK',
      };
    } catch (err) {
      if (axios.isAxiosError(err)) {
        if (err.code === 'ECONNABORTED' || err.response?.status === 504) {
          throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Partner Direct API timed out');
        }
        const status = err.response?.status ?? 503;
        if (status >= 400 && status < 500) {
          throw new AppError(400, 'PARTNER_CHARGE_REJECTED', 'Partner rejected bill charge');
        }
      }
      throw new ServiceUnavailableError(
        'PARTNER_UNAVAILABLE',
        'Partner Direct API is temporarily unavailable'
      );
    }
  },
};
