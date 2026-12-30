import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getIronSession } from "iron-session";
import bcrypt from "bcryptjs";
import { db } from "@/utils/db";
import { sessionOptions, type SessionData } from "@/utils/session";
import { findModel, isEffort, isProvider } from "@/lib/ai/catalog";
import { availableProviders } from "@/lib/ai/models";
import { savedChoice } from "@/utils/aiChoice";
import { cancelSubscription } from "@/utils/cancelSubscription";
import { planAccountDeletion, removeAccountWork } from "@/utils/deleteAccount";
import { deleteUploads, unusedUploadKeys, uploadKeysIn } from "@/utils/uploadCleanup";
import { syncTeamSeats } from "@/utils/teamSeats";
import { readJson } from "@/utils/inputChecks";
import { isUsernameTaken } from "@/utils/username";

async function getSession() {
  return getIronSession<SessionData>(await cookies(), sessionOptions);
}

export async function GET() {
  const session = await getSession();
  if (!session.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await db.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      name: true,
      email: true,
      username: true,
      photoUrl: true,
      title: true,
      bio: true,
      organization: true,
      location: true,
      website: true,
      phone: true,
      aiProvider: true,
      aiModel: true,
      aiEffort: true,
    },
  });

  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });
  // aiProviders: the companies the model picker may offer.
  return NextResponse.json({ ...user, aiProviders: availableProviders() });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await readJson(req) as {
    name?: string;
    username?: string;
    photoUrl?: string;
    title?: string;
    bio?: string;
    organization?: string;
    location?: string;
    website?: string;
    phone?: string;
    aiProvider?: string;
    aiModel?: string;
    aiEffort?: string;
    currentPassword?: string;
    newPassword?: string;
  };

  // Every setting that is text must be text.
  for (const key of ["name", "username", "photoUrl", "title", "bio", "organization", "location", "website", "phone", "aiProvider", "aiModel", "aiEffort", "currentPassword", "newPassword"] as const) {
    if (body[key] !== undefined && typeof body[key] !== "string") return NextResponse.json({ error: `Invalid ${key}` }, { status: 400 });
  }

  // How long each text may be (in characters). A name cannot be empty.
  const LIMITS: Record<string, number> = {
    name: 100, title: 100, organization: 150, location: 150, phone: 40, website: 300, photoUrl: 500, bio: 2000,
  };
  for (const [key, max] of Object.entries(LIMITS)) {
    const value = body[key as keyof typeof body];
    if (typeof value === "string" && value.length > max) {
      return NextResponse.json({ error: `The ${key === "photoUrl" ? "photo address" : key} must be ${max} characters or fewer` }, { status: 400 });
    }
  }
  if (body.name !== undefined && !body.name.trim()) {
    return NextResponse.json({ error: "Name cannot be empty" }, { status: 400 });
  }

  // If changing password, verify current one
  if (body.newPassword) {
    if (!body.currentPassword) {
      return NextResponse.json({ error: "Current password required" }, { status: 400 });
    }
    if (body.newPassword.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 });
    }
    const user = await db.user.findUnique({ where: { id: session.userId } });
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });
    if (!user.password) return NextResponse.json({ error: "No password set" }, { status: 400 });
    const valid = await bcrypt.compare(body.currentPassword, user.password);
    if (!valid) return NextResponse.json({ error: "Current password is incorrect" }, { status: 400 });
  }

  // The company and model are saved as a pair, and must go together.
  if (body.aiProvider !== undefined || body.aiModel !== undefined) {
    const saved = await savedChoice(session.userId);
    const provider = body.aiProvider ?? saved.provider;
    if (!isProvider(provider) || !findModel(provider, body.aiModel ?? saved.model ?? "")) {
      return NextResponse.json({ error: "Invalid AI model" }, { status: 400 });
    }
  }

  if (body.aiEffort !== undefined && !isEffort(body.aiEffort)) {
    return NextResponse.json({ error: "Invalid AI effort" }, { status: 400 });
  }

  // The same rules as when registering or claiming a username (3 to 30 characters, no spaces), and a
  // name that is the same as another person's once case, "_" and "-" are ignored is taken: the page
  // address of a workspace is found by that form of the name.
  if (body.username) {
    body.username = body.username.trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(body.username)) {
      return NextResponse.json(
        { error: "Username may only contain letters, numbers, underscores, and hyphens — no spaces allowed" },
        { status: 400 }
      );
    }
    if (body.username.length < 3 || body.username.length > 30) {
      return NextResponse.json({ error: "Username must be 3 to 30 characters" }, { status: 400 });
    }
    if (await isUsernameTaken(body.username, session.userId)) {
      return NextResponse.json({ error: "Username already taken" }, { status: 409 });
    }
  }

  const updateData: Record<string, unknown> = {};
  if (body.name !== undefined)         updateData.name = body.name;
  if (body.username !== undefined)     updateData.username = body.username || null;
  if (body.photoUrl !== undefined)     updateData.photoUrl = body.photoUrl || null;
  if (body.title !== undefined)        updateData.title = body.title || null;
  if (body.bio !== undefined)          updateData.bio = body.bio || null;
  if (body.organization !== undefined) updateData.organization = body.organization || null;
  if (body.location !== undefined)     updateData.location = body.location || null;
  if (body.website !== undefined)      updateData.website = body.website || null;
  if (body.phone !== undefined)        updateData.phone = body.phone || null;
  if (body.aiProvider !== undefined)   updateData.aiProvider = body.aiProvider;
  if (body.aiModel !== undefined)      updateData.aiModel = body.aiModel;
  if (body.aiEffort !== undefined)     updateData.aiEffort = body.aiEffort;
  if (body.newPassword)                updateData.password = await bcrypt.hash(body.newPassword, 10);

  try {
    const updated = await db.user.update({
      where: { id: session.userId },
      data: updateData,
      select: {
        id: true, name: true, email: true, username: true,
        photoUrl: true, title: true, bio: true,
        organization: true, location: true, website: true, phone: true, aiProvider: true, aiModel: true, aiEffort: true,
      },
    });

    // Refresh session name/username if changed
    if (body.name !== undefined || body.username !== undefined) {
      session.userName = updated.name;
      session.userUsername = updated.username;
      await session.save();
    }

    return NextResponse.json(updated);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    if (msg.includes("Unique constraint") && msg.includes("username")) {
      return NextResponse.json({ error: "Username already taken" }, { status: 409 });
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { password } = await readJson(req) as { password?: string };

  const user = await db.user.findUnique({
    where: { id: session.userId },
    select: { id: true, password: true, stripeSubscriptionId: true },
  });
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  // If user has a password, require it
  if (user.password) {
    if (!password) {
      return NextResponse.json({ error: "Password is required to delete your account" }, { status: 400 });
    }
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return NextResponse.json({ error: "Incorrect password" }, { status: 400 });
  }

  const userId = user.id;

  // What happens to their work, and whether the account can go at all (utils/deleteAccount.ts). Checked
  // before anything is cancelled or deleted.
  const plan = await planAccountDeletion(userId);
  if (plan.blocker) return NextResponse.json({ error: plan.blocker }, { status: 409 });

  // Stop all billing first: the user's own subscription and those of the teams they own (these have no
  // other members, or the deletion would have been refused above). If Stripe cannot cancel one, nothing is
  // deleted, so no account is removed while still being charged.
  try {
    const ownedTeams = await db.team.findMany({ where: { id: { in: plan.ownedTeamIds } }, select: { stripeSubscriptionId: true } });
    await cancelSubscription(user.stripeSubscriptionId);
    for (const t of ownedTeams) await cancelSubscription(t.stripeSubscriptionId);
  } catch (err) {
    console.error(`[profile] could not cancel subscriptions while deleting user ${userId}:`, err);
    return NextResponse.json({ error: "Could not cancel your subscription, so your account was not deleted. Please try again." }, { status: 502 });
  }

  // Teams they belong to (not own): their seat is released after they are gone.
  const joinedTeamIds = (await db.teamMember.findMany({ where: { userId, team: { ownerId: { not: userId } } }, select: { teamId: true } })).map((m) => m.teamId);

  // Their uploaded images, read now because the files that name them are about to be deleted.
  const imageKeys = await unusedUploadKeys((await uploadKeysIn(plan.deleteIds)).filter((k) => k.startsWith(`uploads/${userId}/`)), plan.deleteIds);

  await db.$transaction(async (tx) => {
    // Tokens and sign-in links
    await tx.emailVerificationToken.deleteMany({ where: { userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
    await tx.emailChangeToken.deleteMany({ where: { userId } });
    await tx.oAuthAccount.deleteMany({ where: { userId } });

    // Team memberships and limits
    await tx.teamMember.deleteMany({ where: { userId } });
    await tx.teamAiLimit.deleteMany({ where: { userId } });

    // Their files, comments and sharing
    await removeAccountWork(tx, userId, plan);

    // Datasets and datapoints (older tables)
    const datasets = await tx.dataset.findMany({ where: { userId }, select: { id: true } });   // trashed ones too
    const datasetIds = datasets.map((d) => d.id);
    if (datasetIds.length > 0) {
      await tx.datapoint.deleteMany({ where: { datasetId: { in: datasetIds } } });
      await tx.dataset.deleteMany({ where: { id: { in: datasetIds } } });
    }

    // Finally, delete the user
    await tx.user.delete({ where: { id: userId } });
  });

  // Their uploaded images go from S3 too (a failure is logged and does not undo the deletion).
  await deleteUploads(imageKeys);

  // The teams they left are billed one seat less. Stripe trouble here must not undo the deletion.
  for (const teamId of joinedTeamIds) {
    await syncTeamSeats(teamId).catch((err) => console.error(`[profile] could not update the seats of team ${teamId}:`, err));
  }

  // Clear the session
  session.destroy();

  return NextResponse.json({ ok: true });
}
