using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>Swaps a connected AI prepared for a running plan are kept, so the person can save them from the chat.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231190000_AiPlanSwaps")]
    public partial class AiPlanSwaps : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ai_plan_swaps",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    number = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    connection_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    asks = table.Column<string>(type: "jsonb", nullable: false),
                    mark = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    before = table.Column<string>(type: "jsonb", nullable: true),
                    saved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_plan_swaps", x => x.id);
                    table.ForeignKey(
                        name: "FK_ai_plan_swaps_ai_connections_connection_id",
                        column: x => x.connection_id,
                        principalTable: "ai_connections",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_plan_swaps_training_plans_plan_id",
                        column: x => x.plan_id,
                        principalTable: "training_plans",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_plan_swaps_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "object_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(name: "IX_ai_plan_swaps_connection_id_number", table: "ai_plan_swaps", columns: new[] { "connection_id", "number" });
            migrationBuilder.CreateIndex(name: "IX_ai_plan_swaps_plan_id", table: "ai_plan_swaps", column: "plan_id");
            migrationBuilder.CreateIndex(name: "IX_ai_plan_swaps_user_id", table: "ai_plan_swaps", column: "user_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(name: "ai_plan_swaps");
        }
    }
}
