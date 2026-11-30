// The reads this shop shares with other agent sites, through its action bridge. When
// another site's assistant calls this shop, the bridge loads this module in a hidden
// frame on this shop's origin. It has no page and no visitor data: only the shop's
// published facts and its quote engine.
import { PROFILE } from "../js/shop-profile.js";
import { ShopModel } from "../js/shop-model.js";
import { shopInfoAction, quotePartAction } from "../js/shop-actions.js";

class BridgeActions {
  /**
   * Every site on the web. Both reads return only what this shop's public page shows:
   * its options, published rates, limits and tolerances. Job requests stay on the
   * shop's own page.
   */
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    const model = new ShopModel(PROFILE, null);
    actions.register({
      ...shopInfoAction(() => model.info(), false),
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
    });
    actions.register({
      ...quotePartAction(PROFILE, (args) => model.quote(args)),
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
    });
  }
}

export const registerActions = BridgeActions.registerActions;
