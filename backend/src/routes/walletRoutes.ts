import { Router, type NextFunction, type Request, type Response } from 'express';
import * as c from '../controllers/walletController';

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

export const router = Router();
router.get('/health', wrap(c.health));
router.get('/wallets/:id', wrap(c.getWallet));
router.post('/wallets/:id/spend', wrap(c.spend));
