import Highcharts from "@/lib/highcharts";

test("initializes accessibility before dashboard charts are created", async () => {
  expect(Highcharts.getOptions().accessibility?.enabled).toBe(true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const chart = Highcharts.chart(container, {
    chart: { width: 300, height: 200, animation: false },
    series: [{ type: "column", data: [1, 2] }],
  });
  try {
    expect(chart.options.accessibility?.enabled).toBe(true);
    await import("@/components/bid-size/BidSizeSection");
    expect(() => chart.setSize(320, 210, false)).not.toThrow();
  } finally {
    chart.destroy();
    container.remove();
  }
});
