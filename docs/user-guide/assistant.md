# Assistant

The **Assistant** is a chat for Office and Admin users. Ask it about your stock in your own words,
the way you would ask a colleague, and it looks things up in StockControl to answer. It needs an
administrator to have connected an AI provider; until then the page says so and Send is switched off.

## The rule: nothing is sent until you press Send

Every message to the AI starts from you pressing **Send** (or Enter). Nothing is sent when the page
opens, when you pick a suggestion (that only fills in the box), on a timer or in the background, and
a failed message is never retried for you. Under the message box it says which provider your message
goes to. Each message uses a little of the business's AI credit, and the Costs page (Admins only)
shows what that adds up to.

Your administrator can set a monthly limit; once it is
reached the Assistant pauses until next month, though you can still read your old chats. Engineers
do not see the Assistant, because every message costs the business money.

Please keep customer names and addresses out of anything you type.

## What you can ask

- **Questions**: "What is in the inventory?", "What are we running low on?", "How many 22 mm elbows
  are in the vans?", "What was delivered this week?", "What should I reorder?". Looking things up is
  free, and each answer says "Looked at 2 things": select it to see the lookups behind the answer.
- **Changes**: "Move 6 elbows to the van." The Assistant never changes anything itself. It shows a
  **Proposed change** card with real names and quantities, and nothing happens until you press
  **Confirm**. Confirming is free, runs as you, and is recorded under your name like any other change.
  A proposal expires after 15 minutes. **Cancel** drops it. If the change can no longer be made
  (say the stock has moved since), the card says why and nothing is half done.
- **Photos**: attach up to three photos of a delivery note or a part. **Start photo receipt** passes the live attachments and suggested details to **Goods in**. Attachments are not saved in chat history.
- **Catalogue results**: select **Open item** on a verified catalogue lookup to view its record.
- **Photo receipts**: Ask “What is waiting in Goods in?” The Assistant reads your own list and links to it. Suggestions it saves show on [Goods in](add-stock.md) as **Suggested by the Assistant**, and you still say **Yes, that's it**, set the quantity and press **Add**.
- **ChatGPT connection**: Stock managers can use the same review tools when assisted stock capture and plugin read tools are enabled. Saving suggestions also requires stock write access and enabled plugin write tools.

Changes to users, deleting locations or photos, and map editing are not something the Assistant can do.

## Your chats

The name of the current chat sits beside the page title at the top. Select it to open your chats,
search them by name, pick one up again, or delete one with the bin icon. The pencil beside it
starts a new chat. On a phone the same list opens from the bar above the conversation. Chats are
private to you (not even an administrator reads them in the app) and are removed automatically after
90 days. The same list shows the model, the provider and this month's spend.

Under each answer, the copy button puts the answer on your clipboard. If you scroll up while an
answer is being written, the page stops following it and shows a "Jump to latest" button.

## Treat answers as suggestions

The AI can be wrong. Open "Looked at…" under an answer to see the lookups, and check quantities and names on the
Proposed change card before you press Confirm.
