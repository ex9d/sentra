import type { OperationMap } from "@renderer/api/operation";
import {
  transactionTimeFrameSchema,
  transactionTypeEnumSchema,
} from "@shared/ipc-schemas/transactions";
import { z } from "zod";
import { RobloxAuthService } from "../auth/RobloxAuthService";
import { RobloxUserService } from "../users/UserService";
import { TransactionService } from "./TransactionService";
export const transactionsOperations = {
  get_transaction_types: {
    schema: z.tuple([z.string()]),
    execute: async (cookieRaw) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const authData = await RobloxUserService.getAuthenticatedUser(cookie);
      return TransactionService.getTransactionTypes(cookie, authData.id);
    },
  },
  get_transactions: {
    schema: z.tuple([
      z.string(),
      transactionTypeEnumSchema,
      z.string().optional(),
      z.number().optional(),
    ]),
    execute: async (cookieRaw, transactionType, cursor, limit) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const authData = await RobloxUserService.getAuthenticatedUser(cookie);
      return TransactionService.getTransactions(
        cookie,
        authData.id,
        transactionType,
        cursor,
        limit,
      );
    },
  },
  get_transaction_totals: {
    schema: z.tuple([z.string(), transactionTimeFrameSchema.optional()]),
    execute: async (cookieRaw, timeFrame) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const authData = await RobloxUserService.getAuthenticatedUser(cookie);
      return TransactionService.getTransactionTotals(
        cookie,
        authData.id,
        timeFrame || "Month",
      );
    },
  },
} satisfies OperationMap;
