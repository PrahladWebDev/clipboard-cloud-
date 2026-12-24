'use client';

import Link from 'next/link';
import { useState } from 'react';
import AuthForm from '@/components/AuthForm';
import TopBar from '@/components/TopBar';
import { resetPassword } from '@/lib/auth';

export default function ResetPage() {
  const [done, setDone] = useState(false);
  if (done) {
    return <><TopBar /><main className="narrow"><h1>Password changed</h1><p>All devices have been logged out.</p><Link className="btn" href="/login">Log in</Link></main></>;
  }
  return (
    <AuthForm title="Choose a new password" intro="This logs you out on every device." button="Change password" password="new-password"
      onSubmit={async (_, password) => { await resetPassword(window.location.hash.slice(1), password); setDone(true); }} />
  );
}
