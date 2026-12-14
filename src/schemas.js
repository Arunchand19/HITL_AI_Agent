import { z } from "zod";

export const ADZUNA_COUNTRIES = [
  "at", "au", "be", "br", "ca", "ch", "de", "es", "fr", "gb", "in", "it", "mx", "nl", "nz", "pl", "sg", "us", "za",
];

export const RequestAssessment = z.object({
  isClear: z.boolean().describe("true only if role family AND location are specific enough to search"),
  role: z.string().describe("Normalised job title, e.g. 'Data Analyst'"),
  location: z.string().describe("Normalised location, e.g. 'Bangalore, Karnataka'"),
  country: z.string().describe(`Adzuna country code (${ADZUNA_COUNTRIES.join(",")}) or 'unknown'`),
  seniority: z.string().nullable().describe("junior/mid/senior/lead or null if not stated"),
  workMode: z.enum(["remote", "onsite", "hybrid", "any"]),
  questions: z.array(z.string()).max(3).describe("1-3 targeted questions if not clear, else []"),
  assumptions: z.array(z.string()).describe("Assumptions you made while normalising the request"),
});

export const SearchPlan = z.object({
  titleVariants: z.array(z.string()).min(1).max(5).describe("Title variants to search, most specific first"),
  where: z.string().describe("Location string for the jobs API"),
  country: z.string(),
  maxDaysOld: z.number().int().describe("Only postings newer than this many days"),
  targetPostings: z.number().int().describe("How many postings to aim for in total"),
  rationale: z.string(),
});

export const BatchExtraction = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      relevant: z.boolean().describe("Is this posting genuinely for the target role?"),
      skills: z.array(z.string()).max(15).describe("Specific skills/tools/technologies explicitly requested"),
      payPeriod: z
        .enum(["hourly", "daily", "weekly", "monthly", "annual", "unknown"])
        .describe("Pay period ONLY if the posting text states one; otherwise 'unknown'"),
    }),
  ),
});

export const Confidence = z.enum(["High", "Medium", "Low"]);
export const Outlook = z.enum(["Favourable", "Competitive", "Hard to fill"]);

export const BriefDraft = z.object({
  summary: z.string().describe("2-3 sentences on the market for this role and location"),
  insights: z
    .array(
      z.object({
        statement: z.string(),
        basis: z.enum(["demand", "compensation", "skills", "other"]),
        postingCount: z.number().int().describe("Number of postings behind this insight"),
        confidence: Confidence,
        justification: z.string().describe("Why this confidence level"),
      }),
    )
    .min(1)
    .max(8),
  suggestedTitle: z.string(),
  outlook: z.object({ rating: Outlook, reason: z.string().describe("One line") }),
});
