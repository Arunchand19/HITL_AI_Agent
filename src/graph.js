import { END, InMemoryStore, MemorySaver, START, StateGraph } from "@langchain/langgraph";
import { State } from "./state.js";
import { createNodes } from "./nodes.js";

export function buildGraph(deps, { checkpointer = new MemorySaver(), store = new InMemoryStore() } = {}) {
  const n = createNodes(deps);
  const graph = new StateGraph(State)
    .addNode("intake", n.intake)
    .addNode("assess", n.assess)
    .addNode("clarify", n.clarify)
    .addNode("planSearch", n.plan)
    .addNode("reviewPlan", n.approvePlan)
    .addNode("fetchJobs", n.fetchPostings)
    .addNode("broaden", n.broaden)
    .addNode("analyseBatch", n.analyseBatch)
    .addNode("merge", n.merge)
    .addNode("writeBrief", n.brief)
    .addNode("finalize", n.finalize)
    .addEdge(START, "intake")
    .addEdge("intake", "assess")
    .addConditionalEdges("assess", (s) => (s.pendingQuestions.length ? "clarify" : "planSearch"), ["clarify", "planSearch"])
    .addEdge("clarify", "assess")
    .addConditionalEdges("planSearch", (s) => (s.approvePlan ? "reviewPlan" : "fetchJobs"), ["reviewPlan", "fetchJobs"])
    .addEdge("reviewPlan", "fetchJobs")
    .addConditionalEdges("fetchJobs", n.routeAfterFetch, ["broaden", "analyseBatch", "merge"])
    .addEdge("broaden", "fetchJobs")
    .addEdge("analyseBatch", "merge")
    .addEdge("merge", "writeBrief")
    .addEdge("writeBrief", "finalize")
    .addEdge("finalize", END);
  return graph.compile({ checkpointer, store });
}
