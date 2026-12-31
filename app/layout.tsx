import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Margin — your private library',
  description: 'A quiet, local space for the ideas you chose to keep.'
};

const themeInitScript = `try{var t=localStorage.getItem('margin-theme');document.documentElement.dataset.theme=t==='dark'?'dark':'light';}catch(e){document.documentElement.dataset.theme='light';}`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
