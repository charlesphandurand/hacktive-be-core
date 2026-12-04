import { Request, Response } from 'express';
import { sendSuccess } from '../../lib/response';
import {
  BillerAnalyticsQueryDTO,
  ExportFbiQueryDTO,
  FbiSummaryQueryDTO,
} from './analytics.model';
import { analyticsService, AnalyticsService } from './analytics.service';

/**
 * Express controller serving ADMIN_BIZ and SUPER_ADMIN executive analytics,
 * biller performance rankings, mandate KPIs, and CSV audit exports.
 */
export class AnalyticsController {
  constructor(private readonly service: AnalyticsService = analyticsService) {}

  getFbiSummary = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as FbiSummaryQueryDTO;
    const data = await this.service.getFbiSummary(query);
    sendSuccess(res, 200, 'Executive FBI summary retrieved', data);
  };

  getBillerAnalytics = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as BillerAnalyticsQueryDTO;
    const data = await this.service.getBillerAnalytics(query);
    sendSuccess(res, 200, 'Biller performance analytics retrieved', data);
  };

  getMandateKpis = async (_req: Request, res: Response): Promise<void> => {
    const data = await this.service.getMandateKpis();
    sendSuccess(res, 200, 'Mandate adoption KPIs retrieved', data);
  };

  exportFbiCsv = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ExportFbiQueryDTO;
    const { filename, csvContent } = await this.service.exportFbiCsv(query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  };
}
