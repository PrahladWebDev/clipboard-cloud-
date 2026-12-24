'use client';

import SyntaxHighlighter from 'react-syntax-highlighter';
import { vs, vs2015 } from 'react-syntax-highlighter/dist/esm/styles/hljs';
import { useTheme } from './TopBar';

export default function Code({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <SyntaxHighlighter style={theme === 'light' ? vs : vs2015} customStyle={{ margin: 0, padding: 0, background: 'none', fontSize: 14, lineHeight: 1.55 }} wrapLongLines>
      {text}
    </SyntaxHighlighter>
  );
}
