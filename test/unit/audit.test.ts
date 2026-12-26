import { expect, test } from "bun:test";
import { auditVerdict } from "../../scripts/audit.ts";

test("only a complete audit without advisories passes", () => {
	expect(auditVerdict(0, "{}", "")).toBeNull();
	expect(auditVerdict(1, '{"katex":[{"id":1,"severity":"low"}]}', "")).toContain("found advisories");
	expect(auditVerdict(0, "{}", "warn: skipped a registry")).toContain("did not check every package");
	expect(auditVerdict(1, '{"error":"unreachable"}', "")).toContain("did not complete");
	expect(auditVerdict(null, "", "")).toContain("did not complete");
});
