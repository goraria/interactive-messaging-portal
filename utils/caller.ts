import {
  callResponse,
  CallerError,
} from "@gorth-com/structure/modules/http";
import type { FetcherOptions } from "@gorth-com/structure/modules/http";
import { readResponseBody } from "@gorth-com/structure/utils/formatter";
import type { CallerResponseType } from "@gorth-com/structure/utils/interface";

export interface CallerOptions<Body = unknown, Query = Record<string, unknown>>
  extends FetcherOptions<Body, Query> {
  responseType?: CallerResponseType;
  acceptStatus?: (status: number) => boolean;
}

export async function caller<Data = unknown, Body = unknown, Query = Record<string, unknown>>({
  responseType = "content-type",
  acceptStatus = (status) => status >= 200 && status < 300,
  ...options
}: CallerOptions<Body, Query>) {
  const response = await callResponse(options);
  if (!acceptStatus(response.status)) {
    void response.body?.cancel().catch(() => {});
    throw new CallerError("Request failed", { status: response.status });
  }
  return {
    status: response.status,
    headers: response.headers,
    data: (await readResponseBody(response, responseType)) as Data,
  };
}
