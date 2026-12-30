using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// An AI can sign in as well as use a key. A connection's secrets move to a table of their own, with the keys
    /// already made, so those keep working.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231160000_AiSignIn")]
    public partial class AiSignIn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ai_tokens",
                columns: table => new
                {
                    hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    connection_id = table.Column<Guid>(type: "uuid", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    replaced_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    next_salt = table.Column<byte[]>(type: "bytea", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_tokens", x => x.hash);
                    table.ForeignKey(
                        name: "FK_ai_tokens_ai_connections_connection_id",
                        column: x => x.connection_id,
                        principalTable: "ai_connections",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(name: "IX_ai_tokens_connection_id", table: "ai_tokens", column: "connection_id");

            migrationBuilder.Sql("INSERT INTO ai_tokens (hash, connection_id, expires_at) SELECT key_hash, id, expires_at FROM ai_connections;");

            migrationBuilder.DropIndex(name: "IX_ai_connections_key_hash", table: "ai_connections");
            migrationBuilder.DropColumn(name: "key_hash", table: "ai_connections");
            migrationBuilder.AddColumn<string>(
                name: "client_id",
                table: "ai_connections",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "ai_codes",
                columns: table => new
                {
                    hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    client_id = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    name = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    redirect_uri = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    challenge = table.Column<string>(type: "character varying(43)", maxLength: 43, nullable: false),
                    rights = table.Column<string[]>(type: "text[]", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    used_for = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_codes", x => x.hash);
                    table.ForeignKey(
                        name: "FK_ai_codes_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "object_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(name: "IX_ai_codes_user_id", table: "ai_codes", column: "user_id");
        }

        /// <summary>Connections made by signing in end here: the version before has nowhere to keep them.</summary>
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(name: "ai_codes");
            migrationBuilder.Sql("DELETE FROM ai_connections WHERE client_id IS NOT NULL;");
            migrationBuilder.DropColumn(name: "client_id", table: "ai_connections");
            migrationBuilder.AddColumn<string>(
                name: "key_hash",
                table: "ai_connections",
                type: "character varying(64)",
                maxLength: 64,
                nullable: false,
                defaultValue: "");
            migrationBuilder.Sql("UPDATE ai_connections SET key_hash = ai_tokens.hash FROM ai_tokens WHERE ai_tokens.connection_id = ai_connections.id;");
            migrationBuilder.CreateIndex(name: "IX_ai_connections_key_hash", table: "ai_connections", column: "key_hash", unique: true);
            migrationBuilder.DropTable(name: "ai_tokens");
        }
    }
}
