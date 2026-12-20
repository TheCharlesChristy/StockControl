# Job details

Job details connects stock commitments to a job site. All roles can reserve stock and collect open
reservations. Office and Admin users can assign people, release reservations, and close jobs.

## Read the page

A line under the title says whether the job is Open, Closed or waiting for sign-off, how many
commitments are open, and how many items are at the site. Below it, four tabs keep the page short:

- **Stock** (the first tab) has one line for each item on the job. Each line shows what is
  **Reserved**, what is **On site**, and how much is **left** to collect, with the next action on the
  same line: **Collect to site**, **Put back**, or **Release remaining**. A closed job shows **Return
  to a store** for leftovers instead. Released and finished commitments are under **Show earlier
  commitments**.
- **Cost** (Office and Admin only) shows what the materials used on the job cost.
- **People** shows the assignees, the people whose Home includes the job.
- **Activity** shows the job's history (finished, signed off, sent back, reopened) and its recent
  stock movements: the latest five, then **See all**.

## Assign people — Office and Admin

1. Open the **People** tab and select **Assign someone**.
2. Choose an active user in **Add someone**.
3. Confirm the selection.

Remove an assignee from the same tab. Assignment changes what appears on that person's Home; it does
not move stock.

## Reserve for a job — all roles

1. On an open job, select **Reserve for this job**.
2. Search for and select an **Item**.
3. Enter **Quantity**.
4. Select **Reserve for job**.

Reservation reduces the item’s **Ready to use** quantity, but does not move stock yet. The quantity
must not exceed the item’s current ready-to-use stock. An over-reservation is refused with that
figure and writes nothing.

## Collect stock to site — all roles

1. On the **Stock** tab, find an item with stock left to collect.
2. Select **Collect to site**.
3. Choose a store in **Take from store**.
4. Enter **Quantity**; the dialog defaults to the outstanding amount.
5. Select **Collect to site**.

Collection can be partial and repeated. It moves the collected quantity from the chosen store to the
job-site location. The reservation remains Open until its outstanding quantity reaches zero.

## Release remaining stock — Office and Admin

1. Select **Release remaining** on an open reservation.
2. Enter the required **Reason**.
3. Select **Release remaining**.

The uncollected remainder is cancelled and becomes available again. Collected stock at the job site
is not moved by releasing the remainder.

## Close a job — Office and Admin

1. Select **Close job**.
2. Read the confirmation, including any warning about stock already at the job site.
3. Confirm **Close job**.

Closing releases every uncollected reservation on the job. Stock already at the job site stays there
and remains visible in the job's Stock tab. A closed job cannot accept new reservations or
normal job management actions.

Related: [Jobs](jobs.md), [Item details](item-details.md), [Home](overview.md),
[Transactions](transactions.md).
