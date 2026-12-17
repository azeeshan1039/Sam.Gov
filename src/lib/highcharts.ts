import Highcharts from "highcharts";
import HighchartsAccessibility from "highcharts/modules/accessibility";

if (typeof window !== "undefined" && typeof HighchartsAccessibility === "function") {
  HighchartsAccessibility(Highcharts);
}

export default Highcharts;
