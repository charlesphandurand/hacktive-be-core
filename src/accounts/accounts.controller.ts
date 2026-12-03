import { Request, Response } from 'express';
import { sendSuccess } from '../../lib/response';
import { AccountStatus } from './accounts.model';
import { AccountsService } from './accounts.service';

export class AccountsController {
  constructor(private readonly accountsService = new AccountsService()) {}

  getMyAccounts = async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status as AccountStatus | undefined;
    const accounts = await this.accountsService.listCustomerAccounts(req.auth!.sub, status);
    sendSuccess(res, 200, 'Customer accounts retrieved', accounts);
  };

  getAccountById = async (req: Request, res: Response): Promise<void> => {
    const accountId = Number(req.params.accountId);
    const account = await this.accountsService.getCustomerAccountById(req.auth!.sub, accountId);
    sendSuccess(res, 200, 'Account details retrieved', account);
  };
}
