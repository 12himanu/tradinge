import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  search: vi.fn(),
  scannedId: null as number | null,
}));

vi.mock("@/features/market/api", () => ({
  searchStocks: (...args: unknown[]) => state.search(...args),
}));
vi.mock("@/features/auth/queries", () => ({
  useMe: () => ({ data: { default_exchange: { code: "NEPSE" } } }),
}));
vi.mock("@/features/scanner/queries", () => ({
  useStockScan: (id: number | null) => {
    state.scannedId = id;
    // Pending is enough: the test is about getting from a typed symbol to a request for its scan.
    return { isPending: id !== null, isError: false, data: undefined };
  },
}));

const { ForecastView } = await import("./forecast-view");

const NABIL = { id: 3, symbol: "NABIL", name: "Nabil Bank Limited" };

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ForecastView />
    </QueryClientProvider>,
  );
}

describe("ForecastView", () => {
  beforeEach(() => {
    state.search.mockReset();
    state.scannedId = null;
  });

  it("has a button that loads the typed symbol without picking from the list", async () => {
    state.search.mockResolvedValue([{ id: 9, symbol: "NABBC", name: "Narayani" }, NABIL]);
    show();
    const button = screen.getByRole("button", { name: "Show forecast" });
    expect(button).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Symbol"), { target: { value: "nabil" } });
    fireEvent.click(button);

    await waitFor(() => expect(state.scannedId).toBe(3));
    expect(state.search).toHaveBeenCalledWith("NABIL", "NEPSE");
    expect(screen.queryByText(/Type a symbol and press Show forecast/)).not.toBeInTheDocument();
  });

  it("says so when no stock has that symbol", async () => {
    state.search.mockResolvedValue([]);
    show();
    fireEvent.change(screen.getByLabelText("Symbol"), { target: { value: "ZZZ" } });
    fireEvent.click(screen.getByRole("button", { name: "Show forecast" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("No NEPSE stock called ZZZ");
    expect(state.scannedId).toBeNull();
  });
});
