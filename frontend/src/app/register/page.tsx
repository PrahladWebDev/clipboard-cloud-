'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AuthForm from '@/components/AuthForm';
import { useAuth } from '@/context/AuthContext';

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();
  return (
    <AuthForm title="Sign up" intro="Free, and optional. You can always share with just a code." button="Sign up" email password="new-password"
      onSubmit={async (email, password) => { await register(email, password); router.push('/'); }}>
      <p>Already have an account? <Link href="/login">Log in</Link></p>
    </AuthForm>
  );
}
