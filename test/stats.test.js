import { test } from "node:test";
import assert from "node:assert/strict";
import { annualise, computeSkills, isTitleRelevant, mergePostings, percentile } from "../src/analysis/stats.js";
import { canonicalSkill } from "../src/analysis/skills.js";

test("skill variants merge and count once per posting", () => {
  assert.equal(canonicalSkill("Postgres"), "PostgreSQL");
  assert.equal(canonicalSkill("PostgreSQL"), "PostgreSQL");
  const items = [{ posting: { id: "1" }, extraction: { skills: ["Postgres", "PostgreSQL", "sql"] } }, { posting: { id: "2" }, extraction: { skills: ["postgresql"] } }];
  const s = computeSkills(items);
  assert.equal(s.top.find((x) => x.skill === "PostgreSQL").postings, 2);
});

test("annualise handles hourly, monthly and already-annual pay", () => {
  assert.equal(annualise(50000, "USD").how, "annual");
  assert.equal(annualise(30, "USD").value, 30 * 2080);
  assert.equal(annualise(5000, "USD").value, 60000);
  assert.equal(annualise(40000, "INR", "monthly").value, 480000);
  assert.equal(annualise(3, "USD"), null);
});

test("dedupe collapses re-posted ads", () => {
  const a = { id: "1", title: "Data Analyst", company: "Acme", location: "Pune" };
  const b = { id: "2", title: "data  analyst", company: "ACME", location: "Pune" };
  assert.equal(mergePostings([a], [b]).length, 1);
});

test("title relevance ignores seniority and rejects other professions", () => {
  assert.ok(isTitleRelevant("Senior Data Analyst", ["Data Analyst"]));
  assert.ok(!isTitleRelevant("Data Engineer", ["Data Analyst"]));
  assert.ok(!isTitleRelevant("Civil Engineer", ["Software Engineer"]));
});

test("percentile", () => assert.equal(percentile([1, 2, 3, 4, 5], 0.5), 3));
