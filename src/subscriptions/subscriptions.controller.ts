import { Request, Response } from 'express';
import { sendSuccess } from '../../lib/response';
import {
  ListMandatesQueryDTO,
  RegisterMandateDTO,
  UpdateMandateStatusDTO,
} from './subscriptions.model';
import { subscriptionsService, SubscriptionsService } from './subscriptions.service';

export class SubscriptionsController {
  constructor(private readonly service: SubscriptionsService = subscriptionsService) {}

  registerMandate = async (req: Request, res: Response): Promise<void> => {
    const data = await this.service.registerMandate(req.auth!.sub, req.body as RegisterMandateDTO);
    sendSuccess(res, 201, 'Subscription mandate registered with biometric consent', data);
  };

  listMandates = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ListMandatesQueryDTO;
    const data = await this.service.listMandates(req.auth!.sub, query);
    sendSuccess(res, 200, 'Subscription mandates retrieved', data);
  };

  getCalendar = async (req: Request, res: Response): Promise<void> => {
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    const data = await this.service.getCalendar(req.auth!.sub, month);
    sendSuccess(res, 200, 'Subscription calendar retrieved', data);
  };

  getMandateDetail = async (req: Request, res: Response): Promise<void> => {
    const mandateId = Number(req.params.mandateId);
    const data = await this.service.getMandateDetail(req.auth!.sub, mandateId);
    sendSuccess(res, 200, 'Subscription mandate retrieved', data);
  };

  updateMandateStatus = async (req: Request, res: Response): Promise<void> => {
    const mandateId = Number(req.params.mandateId);
    const data = await this.service.updateMandateStatus(
      req.auth!.sub,
      mandateId,
      req.body as UpdateMandateStatusDTO
    );
    sendSuccess(res, 200, 'Subscription mandate status updated', data);
  };
}

const defaultController = new SubscriptionsController();

export const registerMandateController = defaultController.registerMandate;
export const listMandatesController = defaultController.listMandates;
export const getCalendarController = defaultController.getCalendar;
export const getMandateDetailController = defaultController.getMandateDetail;
export const updateMandateStatusController = defaultController.updateMandateStatus;
