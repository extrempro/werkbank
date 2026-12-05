import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MailLink } from "./MailLink";

describe("MailLink", () => {
  it("hält die Domain zusammen und lässt die Adresse unverändert", () => {
    render(<MailLink address="ina.beispiel@firma-a.example.com" />);
    const link = screen.getByRole("link", { name: "ina.beispiel@firma-a.example.com" });
    expect(link).toHaveAttribute("href", "mailto:ina.beispiel@firma-a.example.com");
    expect(link.querySelector(".mail-domain")).toHaveTextContent("@firma-a.example.com");
    expect(link.textContent).toBe("ina.beispiel@firma-a.example.com");
  });
});
