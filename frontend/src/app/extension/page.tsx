import TopBar from '@/components/TopBar';

export const metadata = { title: 'Browser extension for Clipboard Cloud' };

export default function ExtensionPage() {
  return (
    <>
      <TopBar />
      <main className="narrow">
        <h1>Browser extension</h1>
        <p>Right-click a selection, link, picture or page and send it to your devices. Works in Chrome, Edge and Brave on a computer.</p>
        <a className="btn" href="/clipboard-cloud-extension.zip" download>Download the extension</a>
        <h2>Install it</h2>
        <ol>
          <li>Unzip the file into a folder you will keep.</li>
          <li>Open <code>chrome://extensions</code> and switch on Developer mode.</li>
          <li>Choose Load unpacked and pick the folder.</li>
          <li>Click the extension&rsquo;s icon and type the 6-digit code of your session.</li>
        </ol>
      </main>
    </>
  );
}
