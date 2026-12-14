const CANON = {
  PostgreSQL: ["postgres", "postgresql", "postgre sql", "psql"],
  MySQL: ["mysql", "my sql"],
  "SQL Server": ["sql server", "ms sql", "mssql", "microsoft sql server", "t-sql", "tsql"],
  SQL: ["sql", "structured query language"],
  MongoDB: ["mongo", "mongodb", "mongo db"],
  JavaScript: ["javascript", "js", "java script", "ecmascript", "es6"],
  TypeScript: ["typescript", "ts"],
  "Node.js": ["node", "nodejs", "node js", "node.js"],
  "React": ["react", "reactjs", "react js", "react.js"],
  "Angular": ["angular", "angularjs", "angular js"],
  "Vue.js": ["vue", "vuejs", "vue.js"],
  Python: ["python", "python3", "python 3"],
  Java: ["java", "core java", "java se"],
  "C#": ["c#", "c sharp", "csharp"],
  "C++": ["c++", "cpp"],
  Go: ["go", "golang"],
  Excel: ["excel", "ms excel", "microsoft excel", "advanced excel", "ms-excel"],
  "Power BI": ["power bi", "powerbi", "microsoft power bi", "ms power bi"],
  Tableau: ["tableau", "tableau desktop"],
  "Machine Learning": ["machine learning", "ml"],
  "Deep Learning": ["deep learning", "dl"],
  "Data Visualization": ["data visualization", "data visualisation", "data viz", "dashboards", "dashboarding"],
  AWS: ["aws", "amazon web services", "amazon aws"],
  Azure: ["azure", "microsoft azure"],
  GCP: ["gcp", "google cloud", "google cloud platform"],
  Docker: ["docker", "containers", "containerization"],
  Kubernetes: ["kubernetes", "k8s"],
  Git: ["git", "github", "gitlab", "version control"],
  "CI/CD": ["ci/cd", "cicd", "ci cd", "continuous integration", "continuous delivery"],
  "REST APIs": ["rest", "rest api", "rest apis", "restful", "restful apis", "restful api"],
  Spark: ["spark", "apache spark", "pyspark"],
  Hadoop: ["hadoop", "apache hadoop"],
  Pandas: ["pandas"],
  NumPy: ["numpy"],
  R: ["r", "r programming", "r language"],
  "Statistics": ["statistics", "statistical analysis", "statistical modelling", "statistical modeling"],
  "A/B Testing": ["a/b testing", "ab testing", "a/b tests", "experimentation"],
  ETL: ["etl", "elt", "etl/elt", "data pipelines", "data pipeline"],
  "Data Warehousing": ["data warehousing", "data warehouse", "dwh"],
  Looker: ["looker", "looker studio", "google data studio"],
  Communication: ["communication", "communication skills", "verbal and written communication"],
  Stakeholder: ["stakeholder management", "stakeholder communication"],
};

const norm = (s) => s.toLowerCase().trim().replace(/[\s_]+/g, " ");
const LOOKUP = new Map();
for (const [canon, variants] of Object.entries(CANON)) {
  LOOKUP.set(norm(canon), canon);
  for (const v of variants) LOOKUP.set(norm(v), canon);
}

export function canonicalSkill(raw) {
  if (typeof raw !== "string") return null;
  const n = norm(raw).replace(/^(proficiency in|experience with|knowledge of)\s+/, "");
  if (n.length < 2 || n.length > 40) return null;
  return LOOKUP.get(n) ?? raw.trim();
}
