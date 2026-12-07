import type { CreatorLead } from "./creator-leads";

/** Best first. X = outside the US, so it sits last. */
const GRADES = ["A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D", "X"];

const rank = (l: CreatorLead) => {
  const i = GRADES.indexOf(l.grade ?? "");
  return i < 0 ? GRADES.length : i;
};

/** Graded creators best first, then everyone not graded; fit score breaks ties. */
export const byGrade = (a: CreatorLead, b: CreatorLead) =>
  rank(a) - rank(b) || (b.ugc_score ?? 0) - (a.ugc_score ?? 0);
