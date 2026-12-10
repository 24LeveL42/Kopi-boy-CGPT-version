import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const action = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock("@/lib/referral-actions", () => ({ submitInviteCode: action.submit }));

import { InviteCodeBox } from "@/components/InviteCodeBox";
import { INVITE_MESSAGES } from "@/lib/referrals";

afterEach(() => {
  cleanup();
  action.submit.mockReset();
});

function typeAndSend(code: string) {
  fireEvent.change(screen.getByLabelText("Have an invite code?"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
}

describe("InviteCodeBox", () => {
  it("sends the typed code and shows the thank-you message", async () => {
    action.submit.mockResolvedValue({ ok: true, message: INVITE_MESSAGES.claimed });
    render(<InviteCodeBox />);
    typeAndSend("kb-7k3m");
    expect(await screen.findByRole("status")).toHaveTextContent("Thanks! Your invite code was added.");
    expect(action.submit).toHaveBeenCalledWith("kb-7k3m");
    expect(screen.getByLabelText("Have an invite code?")).toHaveValue("");
  });

  it.each([INVITE_MESSAGES.off, INVITE_MESSAGES.refused, INVITE_MESSAGES.failed])("shows %j and keeps the typed code", async (message) => {
    action.submit.mockResolvedValue({ ok: false, message });
    render(<InviteCodeBox />);
    typeAndSend("KB-7K3M");
    expect(await screen.findByRole("status")).toHaveTextContent(message);
    expect(screen.getByLabelText("Have an invite code?")).toHaveValue("KB-7K3M");
  });

  it("shows try-again if the server call itself fails", async () => {
    action.submit.mockRejectedValue(new Error("network"));
    render(<InviteCodeBox />);
    typeAndSend("KB-7K3M");
    expect(await screen.findByRole("status")).toHaveTextContent(INVITE_MESSAGES.failed);
  });

  it("does nothing with an empty box", () => {
    render(<InviteCodeBox />);
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("button", { name: "Add" }).closest("form")!);
    expect(action.submit).not.toHaveBeenCalled();
  });
});
