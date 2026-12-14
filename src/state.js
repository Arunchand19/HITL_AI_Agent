import { Annotation } from "@langchain/langgraph";
import { mergePostings } from "./analysis/stats.js";

const concat = (a, b) => a.concat(b);
const list = () => [];

export const State = Annotation.Root({
  userId: Annotation(),
  request: Annotation(),
  approvePlan: Annotation(),

  clarifyRounds: Annotation({ reducer: (_, b) => b, default: () => 0 }),
  pendingQuestions: Annotation({ reducer: (_, b) => b, default: list }),
  clarifications: Annotation({ reducer: concat, default: list }),

  plan: Annotation(),
  retries: Annotation({ reducer: (_, b) => b, default: () => 0 }),
  postings: Annotation({ reducer: mergePostings, default: list }),
  searchLog: Annotation({ reducer: concat, default: list }),

  batchResults: Annotation({ reducer: concat, default: list }),
  stats: Annotation(),

  brief: Annotation(),
  markdown: Annotation(),

  assumptions: Annotation({ reducer: concat, default: list }),
  warnings: Annotation({ reducer: concat, default: list }),
});
