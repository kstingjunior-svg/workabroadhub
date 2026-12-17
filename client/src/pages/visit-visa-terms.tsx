/**
 * /visit-visas/terms — Visit Visa Assistance Terms (version shown below).
 * DRAFT v1 written 18 Dec 2026 for the owner's review (business/legal review
 * required before relying on it). Bump VV_TERMS_VERSION when the text changes:
 * customers must accept the current version before paying.
 */
import { Link } from "wouter";
import { usePageSeo } from "@/hooks/use-page-seo";
import { FILE_RETENTION_DAYS_AFTER_CLOSE, VV_TERMS_VERSION } from "@shared/visit-visa-facts";

export default function VisitVisaTermsPage() {
  usePageSeo({ title: "Visit Visa Assistance Terms", description: "What WorkAbroad Hub's visit visa assistance includes, excludes, costs and how refunds and your data are handled.", path: "/visit-visas/terms" });
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-5 text-sm leading-relaxed" data-testid="vv-terms">
      <Link href="/visit-visas" className="text-primary underline">← Visit visas</Link>
      <h1 className="text-2xl font-bold">Visit Visa Assistance Terms</h1>
      <p className="text-xs text-muted-foreground">Version: <span data-testid="vv-terms-version">{VV_TERMS_VERSION}</span>. These terms add to our general <Link href="/terms-of-service" className="underline">Terms of Service</Link>, <Link href="/privacy-policy" className="underline">Privacy Policy</Link> and <Link href="/refund-policy" className="underline">Refund Policy</Link>.</p>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">1. Who we are and what we are not</h2>
        <p>WorkAbroad Hub is an independent information and assistance service. We are not a government, immigration authority, embassy, consulate or visa application centre. Only the relevant immigration authority decides your visa. We cannot speed up, influence or guarantee any decision.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">2. What you buy</h2>
        <p>Each package lists exactly what is included and what is not, on the country page and at checkout. We provide general information and practical help organising your application. We do not provide regulated immigration or legal advice or representation. Where the law requires a licensed adviser (for example for the UK, Canada, Australia and the USA), we do not sell paid help and will point you to the official authority or an appropriately authorised professional.</p>
        <p>You are responsible for the accuracy of your information and documents. You review and approve everything before submitting your own application. We do not sign or submit applications on your behalf. Never give us, or anyone, false or altered documents.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">3. Fees</h2>
        <p>Our price is a WorkAbroad Hub service fee, shown in Kenyan shillings before you pay through M-Pesa or PayPal. It does not include government visa fees, visa-centre service fees, insurance, travel or translation costs. You pay government and visa-centre fees directly to them through the official route — never to WorkAbroad Hub.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">4. Cancellations and refunds</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>If we have not started work on your request, you can cancel and receive a full refund.</li>
          <li>If we fail to deliver what your package includes, you receive a full refund.</li>
          <li>A visa refusal, delay or the authority's decision is not grounds for a refund of work already delivered — no one can guarantee a visa.</li>
          <li>Government and visa-centre fees are set by them and are usually non-refundable; ask them directly.</li>
        </ul>
        <p>Request a refund through your request page or our contact details. See our <Link href="/refund-policy" className="underline">Refund Policy</Link>.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">5. Your documents and data</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>We only ask for documents needed for the service you bought, and explain why before you upload. Uploading is optional unless your package is a document review.</li>
          <li>Files are stored privately. Only you and authorised WorkAbroad Hub staff can open them, through links that expire after 60 seconds. Staff access is logged.</li>
          <li>We never share your documents with third parties or use them to train AI without your explicit, informed consent.</li>
          <li>You can delete your uploads at any time from your request page. We delete remaining files {FILE_RETENTION_DAYS_AFTER_CLOSE} days after your request is closed.</li>
          <li>Your eligibility-checker answers stay on your device unless you start a paid request.</li>
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">6. Status updates</h2>
        <p>Your request page shows the status of WorkAbroad Hub's assistance only. It is not the status of your visa application — only the embassy or immigration authority can tell you that.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">7. Work and other activities</h2>
        <p>A visitor visa does not allow you to work unless the destination's official rules say otherwise. For jobs abroad, use the official work routes listed under Job Destinations.</p>
      </section>
    </main>
  );
}
