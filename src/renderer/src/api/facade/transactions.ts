import * as S from "@shared/ipc-schemas";
import { callApi } from "../call";
export const transactionsApi = {
  getTransactionTypes: (cookie: string) =>
    callApi("get_transaction_types", S.transactionTypesSchema, cookie),
  getTransactions: (
    cookie: string,
    transactionType: S.TransactionTypeEnum,
    cursor?: string,
    limit?: number,
  ) =>
    callApi(
      "get_transactions",
      S.transactionsResponseSchema,
      cookie,
      transactionType,
      cursor,
      limit,
    ),
  getTransactionTotals: (cookie: string, timeFrame?: S.TransactionTimeFrame) =>
    callApi(
      "get_transaction_totals",
      S.transactionTotalsSchema,
      cookie,
      timeFrame,
    ),
};
