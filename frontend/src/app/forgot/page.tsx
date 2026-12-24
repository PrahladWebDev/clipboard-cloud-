'use client';

import { useState } from 'react';
import AuthForm from '@/components/AuthForm';
import TopBar from '@/components/TopBar';
import { forgotPassword } from '@/lib/auth';

export default function ForgotPage() {
  const [sentTo, setSentTo] = useState('');
  if (sentTo) {
    return <><TopBar /><main className="narrow"><h1>Check your email</h1><p>If {sentTo} has an account, a link to choose a new password is on its way. It works for 30 minutes.</p></main></>;
  }
  return (
    <AuthForm title="Forgot your password?" intro="Enter your email and we will send you a link to choose a new one." button="Send link" email
      onSubmit={async (email) => { await forgotPassword(email); setSentTo(email); }} />
  );
}
