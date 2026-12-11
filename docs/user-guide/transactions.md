# Activity

**Activity** in the sidebar opens on **Stock movements**, the append-only record of stock changes
(the old Transactions page, and old `/transactions` links still lead here). Office and Admin users
also get a second tab, **ChatGPT**, where ChatGPT is switched on: see [ChatGPT activity](#chatgpt-activity).

Stock movements are the append-only record of stock changes. They show what happened, when, where,
against which job, and who performed the action when that information is available to your role.

## Who can see what?

- **Engineer:** sees **Your activity** only. The actor filter and Who column are not available.
- **Office and Admin:** see **Every change, and who made it**, including the Who filter and actor
  column.

An item’s **See the full log** link opens this page with the item filter already set. A user detail
page can similarly open the log filtered to one person.

## Filter the log

Press **Filters** to open the filters; with any set, the button shows how many.

- **Item:** enter an item reference, such as `ITM-0001`.
- **Action:** choose Receive, Issue, Transfer, Adjust, Reserve, Collect, or Release.
- **Who:** Office and Admin users can choose a person.
- **From date** and **To date:** enter dates as `dd/mm/yyyy`.
- Use the quick date buttons for today, the last seven days, or all dates.
- Use pagination to move through the filtered result.

The table includes When, Action, Item, Quantity, From, To, Job, Who when permitted, and Reason.
Select an item reference to return to that item’s detail page.

## Export the filtered view

1. Apply the filters you need.
2. Select **Export CSV**.

The export contains the filtered transaction set, including the visible audit fields. It is useful
for sharing a focused item, job, date, or actor history.

## Correcting a mistake

Transactions cannot be edited or deleted. If a count or movement is wrong, use [Item details](item-details.md)
to make a new correction or movement with the appropriate reason. The original entry remains in the
log so the history stays accountable.

Related: [Item details](item-details.md), [User details](user-details.md), [Troubleshooting](troubleshooting.md).

## ChatGPT activity

The **ChatGPT** tab lists what has been done in StockControl through a connected ChatGPT account,
and which accounts are connected, with a button to revoke one. It is only there for Office and
Admin users, and only where ChatGPT access has been switched on. Connecting ChatGPT is also limited
to Office and Admin; an Engineer is told so, and any connection that belongs to an Engineer stops
working. Old `/mcp-activity` links lead to this tab.
