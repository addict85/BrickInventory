package ch.brickinventoryapp.dataapi.device

/**
 * The finance chart's period, kept per device like the web app does: whoever looks at a month does not want to pick it
 * again on every visit. Read synchronously, so the chart starts with it instead of switching after a frame.
 */
public interface ChartPeriodStore {
    /** null until a period was chosen on this device. */
    public fun chartPeriod(): String?
    public fun rememberChartPeriod(period: String)
}
