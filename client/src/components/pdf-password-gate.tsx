/**
 * Locked-PDF password box (2026-12-31, Tony).
 *
 * Shown under the file on the document checks (offer letter, visa, IELTS, job
 * scam). When the customer picks a PDF we ask the server — free, before any
 * payment — whether it needs a password to open. If it does, they type the
 * password once; we confirm it opens, then send it with the paid check in the
 * X-Pdf-Password header. It is held in memory on this page only (never saved
 * in the browser) and the server never logs or stores it.
 *
 * Usage:
 *   <PdfPasswordGate file={file} onReadyChange={setPdfReady} />
 *   fetch(url, { headers: { ...pdfPasswordHeaders(file), ... } })
 */
import { useEffect, useState } from "react";
import { Lock, LockOpen, Loader2, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";

// Memory only — keyed by name + size because the pages copy the File object
// before paying (pinFileInMemory), so object identity changes.
const passwords = new Map<string, string>();
const keyOf = (f: File) => `${f.name}|${f.size}`;

export function pdfPasswordHeaders(file: File | null | undefined): Record<string, string> {
  if (!file) return {};
  const pw = passwords.get(keyOf(file));
  return pw ? { "X-Pdf-Password": encodeURIComponent(pw) } : {};
}

function isPdf(f: File) {
  return f.type === "application/pdf" || /\.pdf$/i.test(f.name);
}

type State = "idle" | "checking" | "open" | "locked" | "wrong" | "unlocked";

async function askServer(file: File, password?: string): Promise<{ locked: boolean; passwordOk: boolean | null }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/tools/pdf-lock-check", {
    method: "POST",
    credentials: "include",
    headers: password ? { "X-Pdf-Password": encodeURIComponent(password) } : {},
    body: form,
  });
  if (!res.ok) throw new Error(`lock check ${res.status}`);
  return res.json();
}

export function PdfPasswordGate({ file, onReadyChange }: { file: File | null; onReadyChange?: (ready: boolean) => void }) {
  const [state, setState] = useState<State>("idle");
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  // Unlocking keeps the box on screen (so the cursor stays in the field after a wrong try).
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPw("");
    if (!file || !isPdf(file)) { setState("idle"); return; }
    if (passwords.has(keyOf(file))) { setState("unlocked"); return; }
    setState("checking");
    askServer(file)
      .then((r) => { if (!cancelled) setState(r.locked ? "locked" : "open"); })
      // If the check itself fails, don't block the customer — the paid check
      // gives the credit back with a clear message if it can't open the file.
      .catch(() => { if (!cancelled) setState("open"); });
    return () => { cancelled = true; };
  }, [file]);

  useEffect(() => {
    onReadyChange?.(!(state === "checking" || state === "locked" || state === "wrong"));
  }, [state, onReadyChange]);

  async function unlock() {
    if (!file || !pw || busy) return;
    setBusy(true);
    try {
      const r = await askServer(file, pw);
      if (!r.locked || r.passwordOk) {
        passwords.set(keyOf(file), pw);
        setState("unlocked");
      } else {
        setState("wrong");
      }
    } catch {
      setState("wrong");
    } finally {
      setBusy(false);
    }
  }

  if (state === "idle" || state === "open") return null;

  if (state === "checking") {
    return (
      <p className="flex items-center gap-2 text-xs text-slate-500" data-testid="pdf-lock-checking">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking the PDF…
      </p>
    );
  }

  if (state === "unlocked") {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900" data-testid="pdf-lock-unlocked">
        <span className="flex items-center gap-2"><LockOpen className="h-4 w-4" /> PDF unlocked. Ready to check.</span>
        <button
          type="button"
          className="text-xs underline"
          onClick={() => { if (file) passwords.delete(keyOf(file)); setPw(""); setState("locked"); }}
          data-testid="button-pdf-change-password"
        >
          Change password
        </button>
      </div>
    );
  }

  // locked / wrong
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2" data-testid="pdf-lock-box">
      <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
        <Lock className="h-4 w-4" /> This PDF is locked with a password
      </p>
      <p className="text-xs text-amber-900/90 leading-relaxed">
        Type the password you use to open it. It's often your ID or passport number, or your date of birth.
        We use it once to read this file and never save it.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(e) => { e.preventDefault(); void unlock(); }}
      >
        <div className="relative flex-1">
          <input
            type={show ? "text" : "password"}
            value={pw}
            onChange={(e) => { setPw(e.target.value); if (state === "wrong") setState("locked"); }}
            onFocus={(e) => { if (state === "wrong") e.currentTarget.select(); }}
            autoComplete="off"
            maxLength={200}
            placeholder="PDF password"
            className="w-full h-10 rounded-md border border-amber-300 bg-white px-3 pr-9 text-sm"
            data-testid="input-pdf-password"
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500"
            aria-label={show ? "Hide password" : "Show password"}
          >
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <Button type="submit" disabled={!pw || busy} className="h-10 bg-amber-600 hover:bg-amber-700 text-white" data-testid="button-pdf-unlock">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Unlock"}
        </Button>
      </form>
      {state === "wrong" && (
        <p className="text-xs font-medium text-red-700" data-testid="pdf-lock-wrong">That password didn't open the file. Please check it and try again.</p>
      )}
      <p className="text-[11px] text-amber-900/80">
        No password? Take screenshots or photos of each page and upload those instead.
      </p>
    </div>
  );
}
