'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AuthForm from '@/components/AuthForm';
import { useAuth } from '@/context/AuthContext';
import { canResetPassword } from '@/lib/auth';

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const [canReset, setCanReset] = useState(false);
  useEffect(() => { canResetPassword().then(setCanReset).catch(() => undefined); }, []);
  return (
    <AuthForm title="Log in" intro="An account keeps your saved items and connects all your devices without a code." button="Log in" email password="current-password"
      onSubmit={async (email, password) => { await login(email, password); router.push('/'); }}>
      <p>{canReset && <><Link href="/forgot">Forgot your password?</Link> </>}No account yet? <Link href="/register">Sign up</Link></p>
    </AuthForm>
  );
}
