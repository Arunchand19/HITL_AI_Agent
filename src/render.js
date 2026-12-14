const fmt = (n) => (n == null ? "n/a" : Math.round(n).toLocaleString("en-US"));
const pct = (x) => (x == null ? "n/a" : `${Math.round(x * 100)}%`);

export function renderMarkdown(b) {
  const L = [];
  const r = b.request;
  L.push(`# Talent Market Brief: ${r.role}, ${r.location}`);
  L.push(`_Generated ${b.generatedAt}_\n`);
  L.push(`## Summary\n${b.summary}\n`);
  L.push(`## Hiring outlook: **${b.hiringOutlook.rating}**\n${b.hiringOutlook.reason}\n`);

  L.push(`## Insights`);
  for (const i of b.insights) L.push(`- **[${i.confidence}]** ${i.statement} _(${i.postingCount} postings; ${i.justification})_`);

  const rec = b.recommendations;
  L.push(`\n## Recommendations`);
  L.push(`- **Suggested job title:** ${rec.suggestedTitle}`);
  L.push(
    rec.salaryBand
      ? `- **Salary band (${rec.salaryBand.currency}, ${rec.salaryBand.period}):** ${fmt(rec.salaryBand.low)} – ${fmt(rec.salaryBand.high)} (median ${fmt(rec.salaryBand.median)}), from ${rec.salaryBand.basedOnPostings} postings that disclose pay`
      : `- **Salary band:** not enough disclosed pay to recommend a band (see run notes)`,
  );
  L.push(`- **Lead the job description with:** ${rec.topSkills.length ? rec.topSkills.map((s) => `${s.skill} (${pct(s.share)})`).join(", ") : "n/a"}`);

  const m = b.metrics;
  L.push(`\n## Metrics (computed from postings)`);
  L.push(`**Demand:** ${m.demand.postings} relevant postings from ${m.demand.employersCount} employers; median age ${m.demand.medianAgeDays ?? "n/a"} days; ${pct(m.demand.shareLast7Days)} posted in the last 7 days, ${pct(m.demand.shareLast30Days)} in the last 30.`);
  if (m.demand.topEmployers.length) L.push(`Top employers: ${m.demand.topEmployers.map((e) => `${e.employer} (${e.postings})`).join(", ")}.`);
  const c = m.compensation;
  L.push(`\n**Compensation (${c.currency}, ${c.period}):** ${c.disclosedCount} of ${m.demand.postings} postings disclose pay (${pct(c.disclosedShare)}).` +
    (c.disclosedCount ? ` Median ${fmt(c.median)}; middle 50% ${fmt(c.p25)} – ${fmt(c.p75)}; range ${fmt(c.min)} – ${fmt(c.max)}.` : ""));
  if (m.skills.top.length) {
    L.push(`\n**Most requested skills** (each counted once per posting, out of ${m.skills.postingsWithExtraction}):\n`);
    L.push(`| Skill | Postings | Share |\n|---|---|---|`);
    for (const s of m.skills.top.slice(0, 12)) L.push(`| ${s.skill} | ${s.postings} | ${pct(s.share)} |`);
  }

  const n = b.runNotes;
  L.push(`\n## Run notes`);
  L.push(`- **Postings:** ${n.postings.fetchedUnique} unique fetched → ${n.postings.titleRelevant} title-relevant → ${n.postings.analysed} analysed (${n.postings.llmRejected} rejected by the LLM relevance check) in ${n.batches} batch(es).`);
  L.push(`- **Search:** ${n.searchCalls} API call(s); broadened ${n.broadeningAttempts} time(s).`);
  if (n.clarifications.length) {
    L.push(`- **Questions asked and answers given:**`);
    for (const q of n.clarifications) L.push(`  - ${q.question} → _${q.answer || "(no answer)"}_`);
  } else L.push(`- **Questions asked:** none (request was clear)`);
  if (n.assumptions.length) L.push(`- **Assumptions:**\n${n.assumptions.map((a) => `  - ${a}`).join("\n")}`);
  if (n.warnings.length) L.push(`- **Warnings:**\n${n.warnings.map((a) => `  - ${a}`).join("\n")}`);
  return L.join("\n") + "\n";
}
