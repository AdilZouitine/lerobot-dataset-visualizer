import { NextRequest } from "next/server";

export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get("url");
  if (!url) {
    return new Response("Missing url parameter", { status: 400 });
  }

  const token = process.env.HF_TOKEN;
  const upstreamHeaders: Record<string, string> = {};

  if (token) {
    upstreamHeaders["Authorization"] = `Bearer ${token}`;
  }

  // Forward Range header so video seeking works correctly
  const range = request.headers.get("range");
  if (range) {
    upstreamHeaders["Range"] = range;
  }

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(url, { headers: upstreamHeaders });
  } catch {
    return new Response("Failed to fetch video from upstream", { status: 502 });
  }

  const responseHeaders = new Headers();
  for (const header of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control"]) {
    const value = upstreamResponse.headers.get(header);
    if (value) responseHeaders.set(header, value);
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: responseHeaders,
  });
}
