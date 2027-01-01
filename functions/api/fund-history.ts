import { handleFundHistoryRequest } from "../../src/server/fundHistory.js";

export const onRequest: PagesFunction = ({ request }) => handleFundHistoryRequest(request);
