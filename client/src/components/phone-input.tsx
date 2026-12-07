/**
 * PhoneInput — country picker + national number field with live validation.
 *
 * 2026-07 (Tony's founder brief): every African citizen must be able to
 * register. This is the reusable input surface for signup, profile edit,
 * verification flows, everywhere a phone is captured.
 *
 * UX contract:
 *   - Country picker shows 🇰🇪 Kenya (+254) — flag + name + dial code.
 *   - Search box inside the dropdown so users can type "nig" → Nigeria.
 *   - National number field auto-strips the trunk zero and rejects non-digits.
 *   - Live validation shows a friendly per-country error under the field.
 *   - Emits `{ e164: "+254712345678", country: <AfricanCountry> }` via onChange.
 *   - Default country auto-detected from browser locale, falls back to Kenya.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ChevronDown, Search, Check } from "lucide-react";
import {
  AFRICAN_COUNTRIES,
  defaultCountry,
  findCountryByIso,
  parseE164,
  looksLikeKenyanMobile,
  toE164,
  validateNationalNumber,
  type AfricanCountry,
} from "@shared/african-countries";

export interface PhoneInputValue {
  /** E.164 formatted string, e.g. "+254712345678". Empty when invalid. */
  e164: string;
  /** Currently selected country. */
  country: AfricanCountry;
  /** Raw national number as the user typed it (digits only). */
  national: string;
  /** True when the national number passes the country's validation rules. */
  valid: boolean;
  /** Present when `valid === false`. */
  error?: string;
}

interface PhoneInputProps {
  /** Callback fires on every change so parent can enable/disable submit. */
  onChange: (value: PhoneInputValue) => void;
  /** Initial ISO country (overrides browser detection). */
  defaultIso?: string;
  /** Initial national number. */
  defaultNational?: string;
  /** Label above the field. */
  label?: string;
  /** Required marker. */
  required?: boolean;
  /** Disable when a request is in-flight. */
  disabled?: boolean;
  /** For form autofill. */
  name?: string;
  /** Test ID prefix. */
  testId?: string;
}

export function PhoneInput({
  onChange,
  defaultIso,
  defaultNational = "",
  label = "Mobile number",
  required = false,
  disabled = false,
  name = "phone",
  testId = "phone-input",
}: PhoneInputProps) {
  // Pick default country — explicit prop → browser locale → Kenya
  const [country, setCountry] = useState<AfricanCountry>(() =>
    defaultCountry({
      iso: defaultIso,
      // 2026-11: time zone first — phones in Kenya almost all report "en-US",
      // which used to preselect 🇺🇸 +1 for Kenyan visitors.
      timeZone: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })(),
      languageTag: typeof navigator !== "undefined" ? navigator.language : undefined,
    }),
  );
  const [national, setNational] = useState<string>(defaultNational.replace(/\D/g, ""));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Emit onChange every time the value or country changes
  useEffect(() => {
    const validation = validateNationalNumber(country, national);
    onChange({
      country,
      national,
      e164: validation.valid ? toE164(country, national) : "",
      valid: validation.valid,
      error: validation.reason,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, national]);

  // Filtered country list based on search.
  //
  // 2026-08 (Tony): search was too literal — "+971" didn't strip the "+"
  // before matching the dial code, and "dubai" didn't find UAE because
  // Dubai is a city. Now:
  //   1. Strip leading "+" from the search so "+971" matches dialCode "971".
  //   2. Include a city/alt-name alias map for common searches (Dubai,
  //      Abu Dhabi, London, Riyadh, New York, etc.) so people naturally
  //      find their country.
  // 2026-10 (Tony): rank by match quality so typing "ke" shows Kenya +254
  // first — not Burkina Faso just because it contains "ke". Order:
  //   1. ISO exact match (ke → KE)
  //   2. Name starts with needle (ke → Kenya)
  //   3. Dial code starts with needle (254 → Kenya, Rwanda, …)
  //   4. City/alias match (nairobi → Kenya)
  //   5. Name contains needle anywhere (ke → Burkina Faso)
  const filteredCountries = useMemo(() => {
    const raw = search.trim();
    if (!raw) return AFRICAN_COUNTRIES;
    const needle = raw.toLowerCase().replace(/^\+/, ""); // strip leading +

    // City / alternative-name → ISO code aliases. Users often type where
    // they LIVE, not the sovereign country name.
    const aliases: Record<string, string> = {
      "dubai": "AE", "abu dhabi": "AE", "sharjah": "AE", "uae": "AE", "emirates": "AE",
      "riyadh": "SA", "jeddah": "SA", "mecca": "SA", "medina": "SA", "ksa": "SA",
      "doha": "QA",
      "kuwait city": "KW",
      "manama": "BH",
      "muscat": "OM",
      "london": "GB", "uk": "GB", "britain": "GB", "england": "GB", "scotland": "GB", "wales": "GB",
      "new york": "US", "nyc": "US", "usa": "US", "america": "US", "states": "US",
      "toronto": "CA", "vancouver": "CA", "montreal": "CA",
      "sydney": "AU", "melbourne": "AU", "perth": "AU", "brisbane": "AU",
      "mumbai": "IN", "delhi": "IN", "bangalore": "IN", "bengaluru": "IN", "kolkata": "IN", "chennai": "IN", "hyderabad": "IN",
      "karachi": "PK", "lahore": "PK", "islamabad": "PK",
      "dhaka": "BD",
      "manila": "PH",
      "jakarta": "ID",
      "bangkok": "TH",
      "beijing": "CN", "shanghai": "CN", "shenzhen": "CN", "guangzhou": "CN", "china prc": "CN",
      "tokyo": "JP",
      "seoul": "KR", "korea": "KR",
      "singapore city": "SG",
      "berlin": "DE", "munich": "DE", "hamburg": "DE", "frankfurt": "DE",
      "paris": "FR",
      "amsterdam": "NL", "rotterdam": "NL", "holland": "NL",
      "madrid": "ES", "barcelona": "ES",
      "rome": "IT", "milan": "IT",
      "moscow": "RU",
      "istanbul": "TR",
      "kyiv": "UA", "kiev": "UA",
      "sao paulo": "BR", "rio": "BR", "rio de janeiro": "BR",
      "buenos aires": "AR",
      "mexico city": "MX",
      "nairobi": "KE",
      "lagos": "NG", "abuja": "NG",
      "cape town": "ZA", "johannesburg": "ZA", "joburg": "ZA", "jozi": "ZA",
      "accra": "GH",
      "cairo": "EG",
      "casablanca": "MA",
      "kampala": "UG",
      "dar es salaam": "TZ", "dodoma": "TZ",
      "addis ababa": "ET",
    };
    const aliasIso = aliases[needle];

    const scored = AFRICAN_COUNTRIES
      .map((c) => {
        const nameLc = c.name.toLowerCase();
        const isoLc = c.iso.toLowerCase();
        let score = 0;
        if (isoLc === needle) score = 100;                   // ISO exact: ke → KE
        else if (nameLc.startsWith(needle)) score = 90;      // "Kenya".startsWith("ke")
        else if (c.dialCode.startsWith(needle)) score = 80;  // 254 → Kenya
        else if (aliasIso && c.iso === aliasIso) score = 70; // nairobi → KE
        else if (nameLc.includes(` ${needle}`)) score = 60;  // word-start inside name
        else if (nameLc.includes(needle)) score = 40;        // substring anywhere
        else if (c.dialCode.includes(needle)) score = 30;    // dial-code substring
        return { c, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name));
    return scored.map((x) => x.c);
  }, [search]);

  const validation = validateNationalNumber(country, national);

  function handleCountrySelect(iso: string) {
    const next = findCountryByIso(iso);
    if (!next) return;
    setCountry(next);
    setPickerOpen(false);
    setSearch("");
    // Focus back into the national field so users can immediately type
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  function handleNationalChange(v: string) {
    // 2026-11: people paste "+254 712 345 678" or type "254712…" — read the
    // country from it instead of showing "number too long".
    const trimmed = v.trim();
    const digits = v.replace(/\D/g, "");
    if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
      const parsed = parseE164(trimmed.startsWith("00") ? digits.slice(2) : digits);
      if (parsed && parsed.national.length >= parsed.country.minNationalLen) {
        setCountry(parsed.country);
        setNational(parsed.national);
        return;
      }
    } else if (digits.startsWith(country.dialCode) && digits.length > country.dialCode.length + country.maxNationalLen - 1
               && digits.length - country.dialCode.length >= country.minNationalLen) {
      setNational(digits.slice(country.dialCode.length));
      return;
    }
    setNational(digits);
  }

  // A Kenyan number typed while another country is selected (e.g. the old 🇺🇸 default).
  const suggestKenya = country.iso !== "KE" && !validation.valid && looksLikeKenyanMobile(national);

  const showError = national.length >= 3 && !validation.valid;

  return (
    <div className="space-y-1.5">
      {label && (
        <label className="block text-sm font-medium text-foreground dark:text-gray-100">
          {label}{" "}
          {required && <span className="text-red-500">*</span>}
        </label>
      )}

      <div className="flex gap-2">
        {/* Country selector */}
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            {/* 2026-10 (Tony): Naukri-style wider picker with country NAME
                visible, so users see "Search / change country" at a glance
                instead of a tiny "+1 ▼" they can miss. Name is hidden on
                very narrow phones to keep the field tap-friendly. */}
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              className="h-10 px-3 gap-2 flex-shrink-0 justify-start min-w-0 max-w-[180px] sm:max-w-[220px]"
              data-testid={`${testId}-country-picker`}
              aria-label={`Country: ${country.name}. Click to search and change.`}
            >
              <span className="text-lg leading-none">{country.flag}</span>
              <span className="hidden sm:inline truncate text-sm font-medium">
                {country.name}
              </span>
              <span className="font-mono text-sm text-muted-foreground">
                +{country.dialCode}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground ml-auto flex-shrink-0" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            side="bottom"
            avoidCollisions
            collisionPadding={12}
            className="w-72 p-0 max-h-[70vh] overflow-hidden flex flex-col"
          >
            <div className="p-2 border-b border-border dark:border-gray-800">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  autoFocus
                  placeholder="Type a country or code (e.g. ke, +254, nairobi)"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-7 h-9 text-sm"
                  data-testid={`${testId}-country-search`}
                />
              </div>
            </div>
            {/* overscroll-contain stops the touch scroll here from
                dragging the parent modal on mobile Safari + Chrome. */}
            <div className="flex-1 overflow-y-auto overscroll-contain py-1" style={{ WebkitOverflowScrolling: "touch" }}>
              {/* 2026-10 (Tony): quick-pick strip for the top signup
                  corridors — only shown when the user hasn't started
                  searching, so it doesn't clutter the search results. */}
              {search.trim() === "" && (
                <div className="px-3 pt-1 pb-2 border-b border-border/60 dark:border-gray-800 mb-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Popular
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {["KE", "UG", "TZ", "AE", "SA", "QA", "GB", "US"]
                      .map((iso) => findCountryByIso(iso))
                      .filter((c): c is AfricanCountry => Boolean(c))
                      .map((c) => (
                        <button
                          key={`quick-${c.iso}`}
                          type="button"
                          onClick={() => handleCountrySelect(c.iso)}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded-full border transition ${
                            c.iso === country.iso
                              ? "bg-teal-100 border-teal-300 text-teal-900 dark:bg-teal-900/30 dark:border-teal-700 dark:text-teal-100"
                              : "bg-muted/50 border-border text-foreground/80 hover:bg-accent dark:bg-gray-900 dark:border-gray-800 dark:text-gray-200 dark:hover:bg-gray-800"
                          }`}
                          data-testid={`${testId}-quick-${c.iso}`}
                        >
                          <span>{c.flag}</span>
                          <span className="font-medium">{c.iso}</span>
                          <span className="font-mono text-muted-foreground">
                            +{c.dialCode}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {filteredCountries.length === 0 && (
                <p className="px-3 py-4 text-xs text-center text-muted-foreground">
                  No country matches "{search}". WorkAbroadHub supports 150+ countries worldwide — try a shorter search or the ISO code (US, GB, IN).
                </p>
              )}
              {filteredCountries.map((c) => (
                <button
                  key={c.iso}
                  type="button"
                  onClick={() => handleCountrySelect(c.iso)}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent dark:hover:bg-gray-800 transition ${
                    c.iso === country.iso ? "bg-teal-50 dark:bg-teal-950/30" : ""
                  }`}
                  data-testid={`${testId}-country-${c.iso}`}
                >
                  <span className="text-lg">{c.flag}</span>
                  <span className="flex-1 truncate">{c.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">+{c.dialCode}</span>
                  {c.iso === country.iso && <Check className="h-3.5 w-3.5 text-teal-600" />}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>

        {/* National number */}
        <Input
          ref={inputRef}
          type="tel"
          inputMode="tel"
          name={name}
          value={national}
          onChange={(e) => handleNationalChange(e.target.value)}
          disabled={disabled}
          placeholder={
            // Africa (top signup regions)
            country.iso === "KE" ? "712345678" :
            country.iso === "NG" ? "8012345678" :
            country.iso === "ZA" ? "821234567" :
            country.iso === "GH" ? "241234567" :
            // Gulf
            country.iso === "AE" ? "501234567" :
            country.iso === "SA" ? "512345678" :
            country.iso === "QA" ? "33123456"  :
            country.iso === "KW" ? "51234567"  :
            country.iso === "BH" ? "36123456"  :
            country.iso === "OM" ? "91234567"  :
            // Global top corridors for Kenyan diaspora
            country.iso === "GB" ? "7700900123" :
            country.iso === "US" ? "2025550123" :
            country.iso === "CA" ? "4165550123" :
            country.iso === "AU" ? "412345678"  :
            country.iso === "DE" ? "15112345678" :
            country.iso === "IN" ? "9876543210" :
            country.iso === "CN" ? "13800138000" :
            `${country.minNationalLen}-digit mobile number`
          }
          autoComplete="tel-national"
          className={`flex-1 h-10 ${showError ? "border-red-500 focus-visible:ring-red-500" : ""}`}
          data-testid={`${testId}-national`}
          aria-invalid={showError}
          aria-describedby={showError ? `${testId}-error` : undefined}
        />
      </div>

      {suggestKenya && (
        <button
          type="button"
          onClick={() => handleCountrySelect("KE")}
          className="w-full text-left rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-sm text-amber-900 dark:text-amber-200"
          data-testid={`${testId}-switch-ke`}
        >
          Is this a Kenyan number? <span className="font-semibold underline">Tap to switch to 🇰🇪 +254</span>
        </button>
      )}

      {/* Live validation error */}
      {showError && !suggestKenya && (
        <p id={`${testId}-error`} className="text-xs text-red-500" data-testid={`${testId}-error`}>
          {validation.reason}
        </p>
      )}

      {/* Helper text when valid */}
      {!showError && national.length >= 3 && validation.valid && (
        <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
          ✓ {toE164(country, national)}
        </p>
      )}

      {/* Guidance for empty state */}
      {national.length === 0 && (
        <p className="text-[11px] text-muted-foreground">
          Enter your mobile number — no leading 0, no spaces. Just the digits after your country code.
        </p>
      )}
    </div>
  );
}
