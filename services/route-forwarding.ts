import { callResponse, toWebResponse } from "@gorth-com/structure/modules/http";
import { forwardRouteRequest } from "@gorth-com/principle/modules/http/route-forwarding";

export async function rawForwardRouteRequest(options: {
  url: URL;
  method: string;
  headers: Headers;
  body?: ArrayBuffer;
}) {
  const response = await forwardRouteRequest(options, {
    noStore: true,
    transport: (url, init) => callResponse({ ...init, url: String(url) }),
  });
  return toWebResponse(response);
}
