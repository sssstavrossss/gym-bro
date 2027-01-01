using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>Weigh-ins a connected AI put together are kept, so the person can log them from the chat.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20270101150000_AiWeighIns")]
    public partial class AiWeighIns : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ai_weigh_ins",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    number = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    connection_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    weigh_in_id = table.Column<Guid>(type: "uuid", nullable: false),
                    local_date = table.Column<DateOnly>(type: "date", nullable: false),
                    kg = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    said = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    changes = table.Column<string>(type: "jsonb", nullable: true),
                    logged_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_weigh_ins", x => x.id);
                    table.ForeignKey(
                        name: "FK_ai_weigh_ins_ai_connections_connection_id",
                        column: x => x.connection_id,
                        principalTable: "ai_connections",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_weigh_ins_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "object_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(name: "IX_ai_weigh_ins_connection_id_number", table: "ai_weigh_ins", columns: new[] { "connection_id", "number" });
            migrationBuilder.CreateIndex(name: "IX_ai_weigh_ins_user_id", table: "ai_weigh_ins", column: "user_id");
            migrationBuilder.CreateIndex(name: "IX_ai_weigh_ins_weigh_in_id", table: "ai_weigh_ins", column: "weigh_in_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(name: "ai_weigh_ins");
        }
    }
}
