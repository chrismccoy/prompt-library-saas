class NewsletterRepository {
  constructor(db) {
    this.db = db;
  }

  async subscribe(email) {
    return this.db("newsletter_subscribers")
      .insert({
        email: email.toLowerCase().trim(),
      })
      .onConflict("email")
      .ignore();
  }

  async listSubscribers() {
    return this.db("newsletter_subscribers").orderBy("created_at", "desc");
  }
}

module.exports = NewsletterRepository;
