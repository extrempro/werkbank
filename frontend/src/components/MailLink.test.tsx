import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MailLink } from "./MailLink";

describe("MailLink", () => {
  it("zeigt die Adresse unverändert in einem Stück, mit Tooltip", () => {
    render(<MailLink address="ina.beispiel@firma-a.example.com" />);
    const link = screen.getByRole("link", { name: "ina.beispiel@firma-a.example.com" });
    expect(link).toHaveAttribute("href", "mailto:ina.beispiel@firma-a.example.com");
    expect(link).toHaveAttribute("title", "ina.beispiel@firma-a.example.com");
    expect(link.querySelector("wbr")).toBeNull();
    expect(link).toHaveClass("mail-link");
  });
});
