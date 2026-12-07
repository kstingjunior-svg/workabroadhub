import { useTranslation } from "react-i18next";
import { languages, type LanguageCode } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Globe } from "lucide-react";

export function LanguageSelector({ compact = false }: { compact?: boolean } = {}) {
  const { i18n } = useTranslation();
  const currentLang = languages.find((l) => l.code === i18n.language) || languages[0];

  const changeLanguage = (code: LanguageCode) => {
    i18n.changeLanguage(code);
    const lang = languages.find((l) => l.code === code);
    if (lang && "dir" in lang) {
      document.documentElement.dir = lang.dir;
    } else {
      document.documentElement.dir = "ltr";
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* 2026-12-07 UI audit: flag emojis render as plain "GB"/"KE" letters
            on Windows — show the language name / code instead. */}
        <Button variant="ghost" size="sm" data-testid="button-language-selector" aria-label={`Language: ${currentLang.name}. Change language`} className="whitespace-nowrap">
          <Globe className="h-4 w-4 mr-1" aria-hidden="true" />
          <span className={compact ? "hidden xl:inline" : "hidden sm:inline"}>{currentLang.name}</span>
          <span className={`${compact ? "xl:hidden" : "sm:hidden"} uppercase text-xs font-semibold`}>{currentLang.code}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {languages.map((lang) => (
          <DropdownMenuItem
            key={lang.code}
            onClick={() => changeLanguage(lang.code)}
            data-testid={`menu-language-${lang.code}`}
          >
            <span className="mr-2 inline-flex w-7 justify-center rounded bg-muted text-[10px] font-semibold uppercase text-muted-foreground" aria-hidden="true">{lang.code}</span>
            {lang.name}
            {i18n.language === lang.code && (
              <span className="ml-auto text-xs text-muted-foreground">✓</span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
