/**
 * Landing — "Watch how it works" (2026-12-31, Tony).
 *
 * Seven 25–36 s vertical how-to videos (real site screens + voiceover), free to
 * watch without logging in. Tap a card → the video plays in a pop-up, with a
 * button to the matching page underneath.
 *
 * Videos are served from vidIQ's permanent CDN (assets.vidiq.com — allowed in
 * the CSP media-src). Posters are our own stills in client/public/tutorials.
 * preload="none": nothing downloads until a visitor presses play.
 */
import { useState } from "react";
import { Link } from "wouter";
import { PlayCircle, ArrowRight } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

const CDN = "https://assets.vidiq.com/compositions/7a20f4d1-0014-47e5-ae59-13bd751c2c89/";

const VIDEOS = [
  // 2026-12-31 (Tony): the "start here" video — register, pay KES 4,500, open the job portals.
  { id: "register", title: "Register & start applying", price: "KES 4,500 / year", poster: "/tutorials/c7-intro.png", src: `${CDN}afgi90zg8qb0xdf7xvk762a9.mp4`, secs: 36, href: "/signup", cta: "Create my free account" },
  { id: "check-cv", title: "Check your CV", price: "KES 50", poster: "/tutorials/c1-intro.png", src: `${CDN}eywo4x0ewycv7znqzqp6l66x.mp4`, secs: 28, href: "/tools/ats-cv-checker", cta: "Check my CV" },
  { id: "revamp-cv", title: "Revamp your CV", price: "KES 200", poster: "/tutorials/c2-intro.png", src: `${CDN}h56olkolb59z72gb0lue5x2c.mp4`, secs: 29, href: "/services/order/cv_fix_lite", cta: "Revamp my CV" },
  { id: "write-cv", title: "Write a CV from scratch", price: "KES 300", poster: "/tutorials/c3-intro.png", src: `${CDN}vrqt4rgzlb3n3stlqf7unvaw.mp4`, secs: 29, href: "/tools/write-from-scratch", cta: "Write my CV" },
  { id: "letters", title: "Cover & motivation letters", price: "from KES 300", poster: "/tutorials/c4-intro.png", src: `${CDN}axpc4om93elw8srd7jecdvwn.mp4`, secs: 28, href: "/tools/write-from-scratch", cta: "Get my letter" },
  { id: "offer", title: "Check an offer letter", price: "KES 300", poster: "/tutorials/c5-intro.png", src: `${CDN}l3oo3d7m988eashxcidmweu1.mp4`, secs: 30, href: "/tools/offer-check", cta: "Check my offer" },
  { id: "other-docs", title: "Check visa, IELTS & job ads", price: "KES 300", poster: "/tutorials/c6-intro.png", src: `${CDN}naxamsz0495m4yihhmjjqy9c.mp4`, secs: 26, href: "/services", cta: "See all checks" },
] as const;

type Video = (typeof VIDEOS)[number];

export function LandingHowToVideos() {
  const [open, setOpen] = useState<Video | null>(null);

  return (
    <section id="how-to-videos" className="px-4 sm:px-6 lg:px-8 py-12 sm:py-16 bg-white" data-testid="section-how-to-videos">
      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-8">
          <p className="text-xs font-semibold tracking-widest uppercase text-emerald-700">Watch how it works</p>
          <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900">30-second guides — no login needed</h2>
          <p className="mt-2 text-slate-600 max-w-2xl mx-auto">Tap a video to see exactly how each service works on WorkAbroad Hub.</p>
        </div>

        <div className="flex sm:grid sm:grid-cols-3 lg:grid-cols-7 gap-4 overflow-x-auto sm:overflow-visible snap-x snap-mandatory pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
          {VIDEOS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setOpen(v)}
              data-testid={`button-howto-${v.id}`}
              className="group shrink-0 w-[42vw] max-w-[180px] sm:w-auto sm:max-w-none snap-start text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-xl"
            >
              <div className="relative aspect-[9/16] rounded-xl overflow-hidden border border-slate-200 shadow-sm bg-emerald-900">
                <img src={v.poster} alt={`How to: ${v.title}`} loading="lazy" className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                <div className="absolute inset-0 bg-black/10 group-hover:bg-black/20 transition-colors" />
                <PlayCircle className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-12 w-12 text-white drop-shadow-lg" aria-hidden />
                <span className="absolute right-2 bottom-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white">0:{String(v.secs).padStart(2, "0")}</span>
              </div>
              <p className="mt-2 text-sm font-semibold text-slate-900 leading-snug">{v.title}</p>
              <p className="text-xs text-slate-500">{v.price}</p>
            </button>
          ))}
        </div>
      </div>

      <Dialog open={!!open} onOpenChange={(o) => { if (!o) setOpen(null); }}>
        <DialogContent className="max-w-sm p-3 sm:p-4 max-h-[95vh] bg-white">
          {open && (
            <>
              <DialogTitle className="pr-10 text-base">{open.title}</DialogTitle>
              <DialogDescription className="sr-only">How-to video: {open.title}</DialogDescription>
              <video
                key={open.id}
                src={open.src}
                poster={open.poster}
                controls
                autoPlay
                playsInline
                preload="none"
                className="w-full max-h-[70vh] aspect-[9/16] rounded-lg bg-black object-contain"
                data-testid="video-howto-player"
              />
              <Link
                href={open.href}
                onClick={() => setOpen(null)}
                className="inline-flex items-center justify-center gap-2 h-11 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                data-testid="link-howto-cta"
              >
                {open.cta} <ArrowRight className="h-4 w-4" />
              </Link>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
