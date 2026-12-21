import usage from '../dist/widgets/Usage.html';
import dashboard from '../dist/widgets/Dashboard.html';
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import orders from '../dist/widgets/OrdersTable.html';
import sales from '../dist/widgets/SalesChart.html';
import form from '../dist/widgets/OrderForm.html';
import taskStatus from '../dist/widgets/TaskStatus.html';

export const widgetUris = {
  usage:'ui://stockroom/usage.html',
  dashboard:'ui://stockroom/dashboard.html',
  orders: 'ui://stockroom/orders-table.html',
  sales: 'ui://stockroom/sales-chart.html',
  form: 'ui://stockroom/order-form.html',
  task: 'ui://stockroom/task-status.html',
};
export function registerWidgets(server: McpServer) {
  for (const [name, uri, text, description] of [
    ['Usage',widgetUris.usage,usage,'Company usage and reset time.'],
    ['Dashboard',widgetUris.dashboard,dashboard,'Compose a KPI, chart, table, report and filter form for the signed-in company.'],
    ['OrdersTable', widgetUris.orders, orders, 'Accessible recent orders table for the signed-in company.'],
    ['SalesChart', widgetUris.sales, sales, 'Sales totals chart with labeled values for the signed-in company.'],
    ['OrderForm', widgetUris.form, form, 'Order entry form; submits create_order through the host.'],
    ['TaskStatus', widgetUris.task, taskStatus, 'Report task progress for the signed-in company, then the finished report summary.'],
  ]) {
    const ui = { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true };
    registerAppResource(server, name, uri, { description, _meta: { ui } }, async () => ({
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text, _meta: { ui } }],
    }));
  }
}
