# Ads on Facebook and Instagram

Ads do not go through PostPilot. Claude drafts them with **Meta's own ads connector**, and you publish them in Ads
Manager. PostPilot stays unable to spend money. Checked 25 December 2026.

The connector needs no Meta app and Meta's pages mention no charge for it. **The ads themselves cost money**, taken from
the payment method in your ad account.

## 1. Set the limits first

Do this for every ad account you want to use.

1. **Spending limit.** In Ads Manager, open **Payment settings > Account spending limit > Options > Set limit**. When it
   is reached, all ads in that account pause. It takes about 15 minutes to start, does not reset by itself each month,
   and is not offered for accounts that use prepaid funds.
2. **What Claude may do.** In Meta Business Suite, open **Settings > Integrations > Ads MCP server** and select the ad
   account. Block budgets above an amount you choose, and block changes to an ad's status if that is offered. Meta
   enforces this, whatever Claude tries. If the page is missing, Meta has not given it to you yet: rely on steps 1 and 3.
3. **What Claude must ask.** In Claude, open the Meta ads connector's **Permissions**. Allow only tools whose names
   contain `_get_` without asking. Set everything else to **Always ask**, above all `ads_activate_entity`: it publishes
   an ad and can start spending.

Never use the ads connector in a scheduled task. Nobody is there to say no.

## 2. Draft an ad

Ask in a normal chat, and name the ad account, the goal, the total budget, the dates and the place:

> Use the Meta ads connector. In the ad account NAME, draft one campaign to get more messages on WhatsApp. Total budget AMOUNT, from DATE to DATE, people in Dhaka aged 25 to 45. Keep it as a draft and do not publish it. Show me the budget in the account's currency, the audience, the text and the picture.

To promote a post that PostPilot has published, ask for a boost of that post and give its link.

## 3. Check and publish it yourself

Open the draft in Ads Manager. Check the ad account, the currency, the total budget, the end date, the audience and the
text. Then publish it there. When Claude asks to publish something, choose **Deny**.

## Stop every ad

In Ads Manager, turn the campaigns off. PostPilot's **Pause everything** button does not stop ads.

## Sources

[Meta ads AI connectors](https://www.facebook.com/business/help/1456422242197840),
[spending limit](https://www.facebook.com/business/help/203321833042958),
[rules for agents](https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-rules-best-practices).
