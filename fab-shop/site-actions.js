// Registers this shop's operations with the agent runtime. agent-manifest.json loads this
// module through "actions.module"; only the names in "actions.agentTools" become model
// tools, called website_<name>. Each action wraps a method of the page object, the same
// method the page's own forms call.
import { App } from "./js/shop-page.js";
import { shopInfoAction, quotePartAction, submitJobAction } from "./js/shop-actions.js";

class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    const page = App.page;
    actions.register(shopInfoAction(() => page.getState(), true));
    actions.register(quotePartAction(page.profile, (args) => page.quote(args)));
    actions.register(submitJobAction(page.profile, (args) => page.submitJobRequest(args)));
  }
}

export const registerActions = SiteActions.registerActions;
