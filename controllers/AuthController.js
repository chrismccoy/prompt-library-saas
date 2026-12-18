const { z } = require("zod");
const { asString } = require("../utils/helpers");

const registerSchema = z.object({
  email: z
    .string({ error: "Please enter a valid email address." })
    .trim()
    .email({ error: "Please enter a valid email address." }),
  password: z
    .string({ error: "Password must be at least 8 characters." })
    .min(8, { error: "Password must be at least 8 characters." }),
});

const publicMessage = (req, err) => {
  if (err && err.isOperational) {
    return err.message;
  }
  req.log.error(err, "AUTH_UNEXPECTED_ERROR");
  return "Something went wrong. Please try again.";
};

class AuthController {
  constructor(authService) {
    this.authService = authService;
  }

  renderLogin = (req, res) => res.render("pages/login", { title: "Login" });

  renderRegister = (req, res) =>
    res.render("pages/register", { title: "Register" });

  register = async (req, res) => {
    const result = registerSchema.safeParse(req.body);
    if (!result.success) {
      req.session.flash = {
        type: "error",
        message: result.error.issues[0].message,
      };
      return res.redirect("/register");
    }

    try {
      await this.authService.register(result.data);

      req.session.flash = {
        type: "success",
        message: "Welcome! You can now log in.",
      };

      res.redirect("/login");
    } catch (e) {
      req.session.flash = { type: "error", message: publicMessage(req, e) };
      res.redirect("/register");
    }
  };

  login = async (req, res) => {
    try {
      const user = await this.authService.login(
        req.body.email,
        req.body.password,
      );

      req.session.userId = user.id;

      req.session.flash = {
        type: "success",
        message: "Welcome back!",
      };

      res.redirect("/library");
    } catch (e) {
      req.session.flash = { type: "error", message: publicMessage(req, e) };
      res.redirect("/login");
    }
  };

  logout = (req, res) => {
    req.session = null;
    res.redirect("/");
  };

  renderForgotPassword = (req, res) => {
    res.render("pages/forgot-password", { title: "Forgot Password" });
  };

  sendResetLink = async (req, res) => {
    const parsed = z.string().trim().email().safeParse(req.body.email);

    if (parsed.success) {
      try {
        await this.authService.requestPasswordReset(parsed.data);
      } catch (err) {
        req.log.error(err, "PASSWORD_RESET_REQUEST_FAILED");
      }
    }

    req.session.flash = {
      type: "success",
      message: "A reset link has been sent if that email exists.",
    };

    res.redirect("/forgot-password");
  };

  renderResetPassword = (req, res) => {
    res.render("pages/reset-password", {
      title: "Reset Password",
      token: asString(req.query.token),
      email: asString(req.query.email),
    });
  };

  resetPassword = async (req, res) => {
    const email = asString(req.body.email);
    const token = asString(req.body.token);
    const { password } = req.body;

    try {
      await this.authService.completePasswordReset(email, token, password);

      req.session.flash = {
        type: "success",
        message: "Password updated! You can now log in.",
      };

      res.redirect("/login");
    } catch (e) {
      req.session.flash = { type: "error", message: publicMessage(req, e) };
      const query = new URLSearchParams({ token, email });
      res.redirect(`/reset-password?${query}`);
    }
  };
}

module.exports = AuthController;
