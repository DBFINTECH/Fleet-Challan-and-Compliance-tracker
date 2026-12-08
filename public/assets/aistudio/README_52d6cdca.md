# BBPS Challan Auto-Pay Integration Pack (AI Studio)

This package provides a server-side BBPS wallet payment flow, Express route handlers + webhook receiver, and a React modal component to replace browser bookmarklet/gateway redirects.

## Contents
- `server/challanBbpsService.ts` — Fetches/validates live challan bills, enforces the auto-pay amount threshold, executes wallet payment with HMAC signing, checks payment status, and saves receipt PDFs locally.
- `server/challanRoutes.ts` — Express router exposing `POST /api/challans/auto-pay`, `GET /api/challans/status/:orderId`, and `POST /api/challans/webhook`.
- `client/AutoPayChallanModal.tsx` — React modal UI for one-click wallet settlement, approval gate above threshold, `Auto-Verify Now`, and receipt link/path display.
- `.env.example` — Environment variables template.

## Setup Steps
1. Copy `.env.example` to `.env` and fill in your BBPS aggregator credentials and Madhya Pradesh biller ID.
2. Mount `challanRouter` in your Express backend:
   ```ts
   import express from 'express';
   import { challanRouter } from './server/challanRoutes';

   const app = express();
   app.use(express.json({
     verify: (req: any, _res, buf) => {
       req.rawBody = buf.toString('utf8');
     },
   }));
   app.use('/api/challans', challanRouter);
   ```
3. Render `<AutoPayChallanModal />` in your Fleet Compliance UI and wire `onPaidSuccess` to update your challan records and trigger notifications.
