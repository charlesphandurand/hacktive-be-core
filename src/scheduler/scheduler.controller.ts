import { Request, Response } from 'express';
import { sendSuccess } from '../../lib/response';
import { RunBatchBodyDTO } from './scheduler.model';
import { schedulerService, SchedulerService } from './scheduler.service';

/**
 * Express controller exposing Admin Ops scheduler status and manual batch triggers.
 */
export class SchedulerController {
  constructor(private readonly service: SchedulerService = schedulerService) {}

  getStatus = async (_req: Request, res: Response): Promise<void> => {
    const status = this.service.getStatus();
    sendSuccess(res, 200, 'Scheduler status retrieved', status);
  };

  runReminders = async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as RunBatchBodyDTO;
    const summary = await this.service.runReminderBatch(body.targetDate);
    sendSuccess(res, 200, 'Reminder batch executed', summary);
  };

  runDebits = async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as RunBatchBodyDTO;
    const summary = await this.service.runDailyDebitBatch(body.targetDate);
    sendSuccess(res, 200, 'Day-H auto-debit batch executed', summary);
  };
}
