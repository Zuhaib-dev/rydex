import { randomInt } from "node:crypto";
import connectDb from "@/lib/db";
import { sendMail } from "@/lib/sendMail";
import User from "@/models/user.model";
import bcrypt from "bcryptjs";
import { getOtpEmailTemplate } from "@/lib/emailTemplate";
import { NextRequest, NextResponse } from "next/server";
import { logSystemEvent } from "@/lib/auditLogger";
import { registerSchema } from "@/lib/validations/auth";
import { rateLimit } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  let requestEmail = "unknown";
  try {
    const ip = req.headers.get("x-forwarded-for") || "unknown-ip";
    const { success } = await rateLimit(`register:${ip}`, 5, 15 * 60); // 5 requests per 15 minutes
    
    if (!success) {
      return NextResponse.json({ message: "Too many registration attempts. Please try again later." }, { status: 429 });
    }

    const body = await req.json();
    
    // Zod Validation
    const validation = registerSchema.safeParse(body);
    if (!validation.success) {
      const errorMsg = validation.error.issues[0]?.message || "Validation failed";
      return NextResponse.json({ message: errorMsg, errors: validation.error.format() }, { status: 400 });
    }

    const { name, email: rawEmail, password } = validation.data;
    const email = rawEmail.toLowerCase();
    requestEmail = email;

    await connectDb();
    let user = await User.findOne({ email });
    if (user && user.isEmailVerified) {
      return NextResponse.json(
        { message: "Email already exists!" },
        { status: 400 },
      );
    }
    const otp = randomInt(100000, 1000000).toString();
    const otpExpiryAt = new Date(Date.now() + 10 * 60 * 1000);
    const hashedOtp = await bcrypt.hash(otp, 10);

    const hashedPassword = await bcrypt.hash(password, 10);
    if (user && !user.isEmailVerified) {
      user.name = name;
      user.password = hashedPassword;
      user.email = email;
      user.otp = hashedOtp;
      user.otpExpiryAt = otpExpiryAt;
      user.otpAttempts = 0;
      await user.save();
    } else {
      user = await User.create({
        name,
        email,
        password: hashedPassword,
        otp: hashedOtp,
        otpExpiryAt,
        otpAttempts: 0,
      });
    }
    // Send OTP email asynchronously
    sendMail(
      email,
      "Verify Your Email - Rydex",
      getOtpEmailTemplate(otp, "Thank you for registering with Rydex! Please use the following OTP to verify your email address.", "Verify Your Email")
    ).catch((err) => console.error("[Background Email Error]:", err));
    
    await logSystemEvent({
      action: "user_signup",
      details: `User registered with email: ${email}`,
      severity: "info",
      category: "auth",
      actor: email,
      targetId: user._id,
      targetModel: "User",
      targetName: name,
    });

    const userResponse = {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
    };

    return NextResponse.json({ message: "Registration successful", user: userResponse }, { status: 201 });
  } catch (error) {
    console.error("Registration error:", error);
    
    await logSystemEvent({
      action: "user_signup_failed",
      details: `Signup attempt failed for email: ${requestEmail}.`,
      severity: "error",
      category: "auth",
      actor: requestEmail,
    });

    // Provide a generic error message to the client to avoid leaking sensitive details
    // like the email body (OTP) if the mailer fails.
    let errorMessage = "An error occurred during registration. Please try again.";
    
    if (error instanceof Error && error.name === "ValidationError") {
      errorMessage = "Validation error. Please check your inputs.";
    } else if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      errorMessage = "Email already registered.";
    }

    return NextResponse.json(
      {
        message: errorMessage,
      },
      { status: 500 },
    );
  }
}
