/**
 * E-ADv — helper errMsg: os dois braços do ternário defensivo
 * (domínios lançam Error; não-Error cobre throw de string por código de
 * terceiros). Um único ponto de branch, testado dos dois lados.
 */
import { describe, expect, it } from "vitest";
import { errMsg } from "../src/app.js";

describe("errMsg", () => {
  it("Error → message", () => {
    expect(errMsg(new Error("domínio"))).toBe("domínio");
  });
  it("não-Error (string/objeto) → 'erro' (braço defensivo)", () => {
    expect(errMsg("string lançada")).toBe("erro");
    expect(errMsg({ code: 1 })).toBe("erro");
    expect(errMsg(null)).toBe("erro");
  });
});
