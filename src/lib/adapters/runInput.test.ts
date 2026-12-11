import { describe, it, expect } from "vitest";
import { readRunInput } from "./runInput";

describe("dashboard form fields reach the server", () => {
  it("keeps the product line and the creator inbox", async () => {
    const fd = new FormData();
    fd.append("file", new Blob([new Uint8Array([1, 2, 3])]), "creators.xlsx");
    fd.append("go_live", "2027-01-20");
    fd.append("budget", "50000");
    fd.append("manager_email", "boss@example.com");
    fd.append("about", "A gentle serum");
    fd.append("creator_email", "prof@example.com");
    const input = await readRunInput(new Request("http://x/api/upload", { method: "POST", body: fd }));
    if ("error" in input) throw new Error(input.error);
    expect(input.campaign).toMatchObject({ about: "A gentle serum", creator_email: "prof@example.com", manager_email: "boss@example.com" });
  });
});
