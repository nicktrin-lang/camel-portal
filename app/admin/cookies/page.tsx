import CountingOptOut from "@/app/components/CountingOptOut";

const EFFECTIVE_DATE = "1 April 2026";

export default function AdminCookiesPage() {
  return (
    <div className="w-full">

      <div className="w-full bg-black px-6 py-16 text-white mb-6">
        <div className="mx-auto max-w-5xl">
          <p className="mb-2 text-sm font-black uppercase tracking-widest text-[#ff7a00]">Legal</p>
          <h1 className="text-4xl font-black text-white md:text-5xl">Cookie Policy</h1>
          <p className="mt-2 text-xs font-bold text-white/40">Effective: {EFFECTIVE_DATE}</p>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-6 space-y-4 pb-10">

        <div className="bg-white p-8">
          <p className="text-sm font-bold text-black/70 leading-relaxed">
            This page explains what cookies are, which ones we use on the Camel Global platform,
            and how you can control them. If you have questions, use our{" "}
            <a href="/admin/contact" className="text-[#ff7a00] hover:underline">contact form</a>.
          </p>
        </div>

        <div className="bg-white p-8">
          <h2 className="text-xs font-black uppercase tracking-widest text-black mb-4 pb-2 border-b border-black/10">What are cookies?</h2>
          <p className="text-sm font-bold text-black/70 leading-relaxed">
            Cookies are small text files stored on your device when you visit a website.
            They&apos;re used for all sorts of things — from keeping you logged in, to understanding
            how people use a site so we can improve it. Some cookies are essential and the site
            won&apos;t work without them. Others are optional.
          </p>
        </div>

        <div className="bg-white p-8">
          <h2 className="text-xs font-black uppercase tracking-widest text-black mb-6 pb-2 border-b border-black/10">Cookies we use</h2>

          <div className="mb-4 overflow-hidden">
            <div className="bg-black px-5 py-3 flex items-center gap-3">
              <span className="inline-block bg-white px-3 py-0.5 text-xs font-black text-black">Essential</span>
              <span className="text-sm font-bold text-white">Always active — cannot be turned off</span>
            </div>
            <div className="bg-[#f0f0f0] px-5 py-4 space-y-4">
              <div>
                <p className="text-sm font-black text-black">Authentication cookies (Supabase)</p>
                <p className="text-sm font-bold text-black/60 mt-1">These keep you logged in to your account. Without them, you&apos;d be signed out every time you navigate to a new page. They expire when your session ends or after a fixed period.</p>
              </div>
              <div>
                <p className="text-sm font-black text-black">Cookie consent preference (localStorage)</p>
                <p className="text-sm font-bold text-black/60 mt-1">Stores whether you&apos;ve accepted or rejected non-essential cookies, so we don&apos;t ask you every time you visit. Stored in your browser&apos;s local storage, not as a traditional cookie.</p>
              </div>
            </div>
          </div>

          <div className="overflow-hidden">
            <div className="bg-[#ff7a00] px-5 py-3 flex items-center gap-3">
              <span className="inline-block bg-white px-3 py-0.5 text-xs font-black text-[#ff7a00]">Analytics</span>
              <span className="text-sm font-bold text-white">Only set if you accept cookies</span>
            </div>
            <div className="bg-[#f0f0f0] px-5 py-4">
              <p className="text-sm font-black text-black">Google Analytics (_ga, _ga_*)</p>
              <p className="text-sm font-bold text-black/60 mt-1">
                These help us understand how people use the site — which pages are popular, how long people spend on each page, and where they come from.
                The data is aggregated and anonymous. Google&apos;s own privacy policy governs how Google handles this data.
              </p>
              <p className="text-sm font-bold text-black/40 mt-1">Expires: up to 2 years.</p>
            </div>
          </div>

          <div className="mt-4 overflow-hidden">
            <div className="bg-black px-5 py-3 flex items-center gap-3">
              <span className="inline-block bg-white px-3 py-0.5 text-xs font-black text-black">Anonymous ID</span>
              <span className="text-sm font-bold text-white">On, you can opt out</span>
            </div>
            <div className="bg-[#f0f0f0] px-5 py-4">
              <p className="text-sm font-black text-black">Our own visit counter</p>
              <p className="text-sm font-bold text-black/60 mt-1">We count visits ourselves so we know how many real people use the site. To count each person once, your browser keeps a random anonymous ID (it isn&apos;t a cookie and is never sent to anyone else). We only count a page once you&apos;ve actually looked at it for a couple of seconds. For each counted page we record the page, the site language, your country, whether you&apos;re on a mobile and whether you&apos;re signed in. We don&apos;t keep your IP address, and the ID can&apos;t be linked to you. The ID is replaced after 13 months and the records are deleted after about 13 months. You can opt out below: then nothing is kept on your device and you aren&apos;t counted.</p>
              <CountingOptOut counted="Your visits are counted anonymously." optedOut="You&apos;ve opted out: your visits aren&apos;t counted." optOut="Don&apos;t count my visits" optIn="Count my visits again" />
              <p className="text-sm font-bold text-black/60 mt-2">We also use Cloudflare Web Analytics, which counts visits without cookies or fingerprinting and stores nothing on your device.</p>
            </div>
          </div>
        </div>

        <div className="bg-white p-8">
          <h2 className="text-xs font-black uppercase tracking-widest text-black mb-4 pb-2 border-b border-black/10">How to manage your preferences</h2>
          <p className="text-sm font-bold text-black/70 leading-relaxed mb-3">
            When you first visit the site, a banner lets you accept all cookies or reject non-essential ones. If you change your mind:
          </p>
          <ul className="list-disc list-inside space-y-2 text-sm font-bold text-black/70">
            <li>Clear your browser&apos;s local storage for portal.camel-global.com and the banner will reappear</li>
            <li>Use your browser&apos;s built-in cookie settings to delete or block cookies at any time</li>
            <li>Visit your browser&apos;s privacy settings to manage analytics preferences</li>
          </ul>
          <p className="mt-3 text-sm font-bold text-black/70">Note: blocking essential cookies will break the login functionality of the platform.</p>
        </div>

        <div className="bg-white p-8">
          <h2 className="text-xs font-black uppercase tracking-widest text-black mb-4 pb-2 border-b border-black/10">Third-party cookies</h2>
          <p className="text-sm font-bold text-black/70 leading-relaxed">
            Some features use third-party services that may set their own cookies — including Google Maps (location features) and Cloudflare Turnstile (bot prevention).
            These services have their own privacy and cookie policies.
          </p>
        </div>

        <div className="bg-white p-8">
          <h2 className="text-xs font-black uppercase tracking-widest text-black mb-4 pb-2 border-b border-black/10">Changes to this policy</h2>
          <p className="text-sm font-bold text-black/70">
            We may update this page as we add new features or change our analytics setup.
            The effective date at the top will always reflect the most recent version.
          </p>
        </div>

        <div className="bg-white p-8">
          <h2 className="text-xs font-black uppercase tracking-widest text-black mb-4 pb-2 border-b border-black/10">Questions?</h2>
          <p className="text-sm font-bold text-black/70">
            Use our <a href="/admin/contact" className="text-[#ff7a00] hover:underline">contact form</a> and we&apos;ll get back to you.
          </p>
        </div>

        <p className="text-xs font-bold text-black/30 text-center pb-4">
          Camel Global Cookie Policy — Effective {EFFECTIVE_DATE}
        </p>
      </div>
    </div>
  );
}