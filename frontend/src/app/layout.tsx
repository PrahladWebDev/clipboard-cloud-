import '@fontsource-variable/archivo/wdth.css';
import '@/styles/globals.css';
import { AuthProvider } from '@/context/AuthContext';
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister';

// Runs before the first paint, so the page never flashes in the other theme.
const themeScript = `(function(){var t;try{t=localStorage.getItem('theme')}catch(e){}if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t)})();`;

export const metadata = {
  title: 'Clipboard Cloud: copy here, paste there',
  description: 'Move text, links and files between your phone and computer with a QR code or a 6-digit code. No login needed.',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Clipboard Cloud' },
};

export const viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#dfe8f3' },
    { media: '(prefers-color-scheme: dark)', color: '#11173b' },
  ],
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AuthProvider>{children}</AuthProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
