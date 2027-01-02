import { useMemo, useState } from "react";
import { useAppNavigate } from "@/components/app-link";
import { AddChildLink } from "@/components/add-child-link";
import { usePageBackHandler } from "@/hooks/use-page-back-handler";
import { useTranslation } from "react-i18next";
import { useListChildren } from "@workspace/api-client-react";
import { ageBandForLifeSkills, ageBandLabel } from "@workspace/life-skills";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Compass, ChevronLeft } from "lucide-react";
import { LifeSkillsZone } from "@/components/life-skills-zone";
import { HubModuleGateWrap } from "@/components/hub-module-gate-wrap";

export default function LifeSkillsPage() {
  const { t } = useTranslation();
  const { back } = useAppNavigate();
  const lang: "en" = "en";
  const childrenQuery = useListChildren();
  const children = useMemo(
    () => (childrenQuery.data ?? []).filter((c) => c.age >= 2 && c.age < 16),
    [childrenQuery.data],
  );
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const effective = children.find((c) => c.id === selectedId) ?? children[0] ?? null;

  usePageBackHandler(() => {
    back("life-skills-back");
    return true;
  }, [back]);

  return (
    <div className="container mx-auto max-w-2xl p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => back("life-skills-back")}>
          <ChevronLeft className="h-4 w-4" />
          {t("pages.life_skills_page.back")}
        </Button>
        <Compass className="h-5 w-5 text-emerald-600" />{/* audit-ok: brand emerald for life-skills marker, mirrors hub icon */}
        <h1 className="text-xl font-bold">{t("pages.life_skills_page.title")}</h1>
      </div>

      {childrenQuery.isLoading && (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">{t("pages.life_skills_page.loading")}</CardContent>
        </Card>
      )}

      {!childrenQuery.isLoading && children.length === 0 && (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">
            {t("pages.life_skills_page.empty_message")}
            <div className="mt-3">
              <AddChildLink source="life-skills-add-child">
                <Button size="sm">{t("pages.life_skills_page.add_a_child")}</Button>
              </AddChildLink>
            </div>
          </CardContent>
        </Card>
      )}

      {!childrenQuery.isLoading && children.length > 0 && (
        <HubModuleGateWrap
          featureId="hub_life_skills"
          childId={effective?.id ?? null}
          childName={effective?.name ?? children[0]?.name ?? "your child"}
        >
          {children.length > 1 && (
            <div className="flex gap-2 flex-wrap mb-4">
              {children.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                    effective?.id === c.id
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background text-muted-foreground border-muted"
                  }`}
                >
                  {c.name} · {ageBandLabel(ageBandForLifeSkills(c.age), lang)}
                </button>
              ))}
            </div>
          )}

          {effective && (
            <LifeSkillsZone
              key={effective.id}
              child={{ id: effective.id, name: effective.name, age: effective.age }}
            />
          )}
        </HubModuleGateWrap>
      )}
    </div>
  );
}
