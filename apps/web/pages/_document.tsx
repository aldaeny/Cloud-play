import { Html, Head, Main, NextScript } from 'next/document';
import { BOOT_SCRIPT } from '../src/lib/boot';
import { accountsRuntimeScript } from '../src/lib/supabase';

/**
 * The document opens in Arabic/RTL (the server's reference language) and the
 * boot script corrects language and appearance before the first paint, using
 * the device's stored preferences. React then takes over through AppProviders.
 */
// suppressHydrationWarning: the boot script rewrites lang/dir/theme on <html>
// before hydration, which is expected, never a real mismatch.
export default function Document() {
  return (
    <Html lang="ar" dir="rtl" suppressHydrationWarning>
      <Head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        {/* Free accounts: the server's runtime envs reach the browser bundle. */}
        <script dangerouslySetInnerHTML={{ __html: accountsRuntimeScript() }} />
        <meta name="color-scheme" content="dark light" />
        <meta name="theme-color" content="#05060A" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
