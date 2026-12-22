import type { Metadata, Viewport } from "next"
import { Inter, Manrope } from "next/font/google"
import "./globals.css"
import "./field.css"

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" })
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope" })

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "https://success-management-ruddy.vercel.app"),
  title: { default: "Success Management", template: "%s · Success Management" },
  description: "Administration, vagtplan, tilbud og mail for servicevirksomheder.",
  robots: { index: false, follow: false },
  icons: { icon: [{ url: "/favicon-32.png", sizes: "32x32", type: "image/png" }, { url: "/favicon-192.png", sizes: "192x192", type: "image/png" }], apple: { url: "/apple-icon.png", sizes: "180x180", type: "image/png" } },
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" }

/**
 * Runs before anything else, without needing the app's own JavaScript:
 * 1) once per browser, removes the service worker and saved copies from the 10-12-2026 release that stopped the app from starting, then reloads;
 * 2) reports script files that fail to load and other early errors to /api/client-error;
 * 3) if one of the app's own scripts is gone while the page opens (a new version was just released), reloads the page once, at most every other minute.
 */
const rescue = `(function(){try{
var send=function(k,m,s){try{navigator.sendBeacon&&navigator.sendBeacon('/api/client-error',JSON.stringify({kind:k,message:String(m||'').slice(0,300),src:String(s||'').slice(0,300),url:location.pathname,sw:!!(navigator.serviceWorker&&navigator.serviceWorker.controller),ua:navigator.userAgent.slice(0,160)}))}catch(e){}};
window.addEventListener('error',function(e){var t=e.target;if(t&&t!==window&&(t.src||t.href)){send('load-failed',t.tagName,t.src||t.href);if(t.tagName==='SCRIPT'&&document.readyState!=='complete'&&navigator.onLine!==false&&String(t.src).indexOf(location.origin+'/_next/static/')===0){var n=Date.now(),l=Number(sessionStorage.getItem('sm-reload')||0);if(n-l>120000){sessionStorage.setItem('sm-reload',String(n));setTimeout(function(){location.reload()},400)}}}else send('early-error',e.message,e.filename)},true);
var key='sm-sw-reset-4';
if('serviceWorker' in navigator&&!localStorage.getItem(key)){localStorage.setItem(key,'1');
navigator.serviceWorker.getRegistrations().then(function(rs){if(!rs.length)return false;return Promise.all(rs.map(function(r){return r.unregister()})).then(function(){return window.caches?caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))}):null}).then(function(){return true})}).then(function(had){if(had){send('sw-reset','removed old service worker','');location.reload()}}).catch(function(){})}
}catch(e){}})()`

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="da" className={`${inter.variable} ${manrope.variable} bg-background`}>
      <body className="font-sans antialiased">
        <script dangerouslySetInnerHTML={{ __html: rescue }} />
        {children}
      </body>
    </html>
  )
}
