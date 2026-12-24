import { NextResponse } from 'next/server';

export const dynamic = 'force-static';

/** Tells the browser extension where this site's server is. */
export function GET() {
  return NextResponse.json({ app: 'clipboard-cloud', api: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000' });
}
